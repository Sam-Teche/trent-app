const express = require("express");
const { body, validationResult } = require("express-validator");
const User = require("../models/User");
const Post = require("../models/Post");
const Notification = require("../models/Notification");
const Report = require("../models/Report");
const { upload, cloudinary } = require("../utils/cloudinary");
const {
  moderateContent,
  extractHashtags,
  extractMentions,
} = require("../utils/contentFilter");

const router = express.Router();

// POST /api/posts
router.post(
  "/",
  upload.array("media", 10),
  [
    body("content").optional().isLength({ max: 2000 }).trim(),
    body("visibility").optional().isIn(["public", "followers", "private"]),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const { content = "", visibility = "public" } = req.body;
      const userId = req.user._id;

      // Validate content or media
      if (!content.trim() && (!req.files || req.files.length === 0)) {
        return res.status(400).json({
          success: false,
          message: "Post must contain either text content or media",
        });
      }

      // Moderate content
      const contentModeration = moderateContent(content);
      if (!contentModeration.isClean) {
        return res.status(400).json({
          success: false,
          message: "Post contains inappropriate content",
        });
      }

      // Process media files
      const media = [];
      if (req.files && req.files.length > 0) {
        for (const file of req.files) {
          media.push({
            type: file.mimetype.startsWith("video/") ? "video" : "image",
            url: file.path,
            publicId: file.filename,
          });
        }
      }

      // Extract hashtags and mentions
      const hashtags = extractHashtags(content);
      const mentionUsernames = extractMentions(content);

      // Find mentioned users
      const mentionedUsers = await User.find({
        username: { $in: mentionUsernames },
      });

      // Create post
      const post = new Post({
        user: userId,
        content: contentModeration.cleanText,
        media,
        visibility,
        hashtags,
        mentions: mentionedUsers.map((user) => user._id),
      });

      await post.save();

      // Update user posts count
      await User.findByIdAndUpdate(userId, {
        $inc: { postsCount: 1 },
      });

      // Populate post data
      await post.populate([
        { path: "user", select: "username fullName profilePicture" },
        { path: "mentions", select: "username fullName" },
      ]);

      // Create mention notifications
      for (const mentionedUser of mentionedUsers) {
        if (mentionedUser._id.toString() !== userId.toString()) {
          const notification = new Notification({
            recipient: mentionedUser._id,
            sender: userId,
            type: "mention",
            post: post._id,
            message: `${req.user.username} mentioned you in a post`,
          });
          await notification.save();

          // Send real-time notification
          const io = req.app.get("io");
          const connectedUsers = req.app.get("connectedUsers");

          if (connectedUsers.has(mentionedUser._id.toString())) {
            io.to(connectedUsers.get(mentionedUser._id.toString())).emit(
              "notification",
              {
                type: "mention",
                message: `${req.user.username} mentioned you in a post`,
                post: {
                  id: post._id,
                  content: post.content.substring(0, 50) + "...",
                },
                sender: {
                  id: req.user._id,
                  username: req.user.username,
                  profilePicture: req.user.profilePicture,
                },
              }
            );
          }
        }
      }

      res.status(201).json({
        success: true,
        message: "Post created successfully",
        data: { post },
      });
    } catch (error) {
      console.error("Create post error:", error);
      res.status(500).json({
        success: false,
        message: "Error creating post",
      });
    }
  }
);

// GET /api/posts/feed
router.get("/feed", async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;
    const userId = req.user._id;

    // Get current user's following list
    const currentUser = await User.findById(userId);
    const followingIds = [...currentUser.following, userId]; // Include own posts

    // Create feed algorithm query
    const feedQuery = {
      user: { $in: followingIds },
      $or: [
        { visibility: "public" },
        {
          visibility: "followers",
          user: { $in: followingIds },
        },
        {
          visibility: "private",
          user: userId,
        },
      ],
    };

    const posts = await Post.find(feedQuery)
      .populate("user", "username fullName profilePicture isVerified")
      .populate("comments.user", "username fullName profilePicture")
      .populate("comments.replies.user", "username fullName profilePicture")
      .populate("mentions", "username fullName")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    // Add user interaction data
    const postsWithInteractions = posts.map((post) => {
      const postObj = post.toObject();
      postObj.isLiked = post.likes.includes(userId);
      postObj.isShared = post.shares.some(
        (share) => share.user.toString() === userId.toString()
      );
      return postObj;
    });

    const totalCount = await Post.countDocuments(feedQuery);

    res.json({
      success: true,
      data: {
        posts: postsWithInteractions,
        totalCount,
        page,
        limit,
        totalPages: Math.ceil(totalCount / limit),
      },
    });
  } catch (error) {
    console.error("Get feed error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching feed",
    });
  }
});

// GET /api/posts/:postId
router.get("/:postId", async (req, res) => {
  try {
    const { postId } = req.params;
    const userId = req.user._id;

    const post = await Post.findById(postId)
      .populate("user", "username fullName profilePicture isVerified")
      .populate("comments.user", "username fullName profilePicture")
      .populate("comments.replies.user", "username fullName profilePicture")
      .populate("mentions", "username fullName");

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    // Check if user can view this post
    const canView =
      post.visibility === "public" ||
      (post.visibility === "followers" &&
        (post.user._id.toString() === userId.toString() ||
          post.user.followers.includes(userId))) ||
      (post.visibility === "private" &&
        post.user._id.toString() === userId.toString());

    if (!canView) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to view this post",
      });
    }

    const postObj = post.toObject();
    postObj.isLiked = post.likes.includes(userId);
    postObj.isShared = post.shares.some(
      (share) => share.user.toString() === userId.toString()
    );

    res.json({
      success: true,
      data: { post: postObj },
    });
  } catch (error) {
    console.error("Get post error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching post",
    });
  }
});

// PUT /api/posts/:postId
router.put(
  "/:postId",
  [
    body("content").optional().isLength({ max: 2000 }).trim(),
    body("visibility").optional().isIn(["public", "followers", "private"]),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const { postId } = req.params;
      const { content, visibility } = req.body;
      const userId = req.user._id;

      const post = await Post.findById(postId);
      if (!post) {
        return res.status(404).json({
          success: false,
          message: "Post not found",
        });
      }

      // Check if user owns the post
      if (post.user.toString() !== userId.toString()) {
        return res.status(403).json({
          success: false,
          message: "You can only edit your own posts",
        });
      }

      // Moderate content if provided
      let cleanContent = post.content;
      if (content !== undefined) {
        const contentModeration = moderateContent(content);
        if (!contentModeration.isClean) {
          return res.status(400).json({
            success: false,
            message: "Post contains inappropriate content",
          });
        }
        cleanContent = contentModeration.cleanText;
      }

      // Update post
      const updateFields = {};
      if (content !== undefined) {
        updateFields.content = cleanContent;
        updateFields.hashtags = extractHashtags(cleanContent);
        updateFields.isEdited = true;
        updateFields.editedAt = new Date();
      }
      if (visibility !== undefined) {
        updateFields.visibility = visibility;
      }

      const updatedPost = await Post.findByIdAndUpdate(postId, updateFields, {
        new: true,
      }).populate("user", "username fullName profilePicture isVerified");

      res.json({
        success: true,
        message: "Post updated successfully",
        data: { post: updatedPost },
      });
    } catch (error) {
      console.error("Update post error:", error);
      res.status(500).json({
        success: false,
        message: "Error updating post",
      });
    }
  }
);

// DELETE /api/posts/:postId
router.delete("/:postId", async (req, res) => {
  try {
    const { postId } = req.params;
    const userId = req.user._id;

    const post = await Post.findById(postId);
    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    // Check if user owns the post
    if (post.user.toString() !== userId.toString()) {
      return res.status(403).json({
        success: false,
        message: "You can only delete your own posts",
      });
    }

    // Delete media files from Cloudinary
    for (const mediaItem of post.media) {
      if (mediaItem.publicId) {
        try {
          await cloudinary.uploader.destroy(mediaItem.publicId, {
            resource_type: mediaItem.type === "video" ? "video" : "image",
          });
        } catch (cloudinaryError) {
          console.error("Error deleting from Cloudinary:", cloudinaryError);
        }
      }
    }

    // Delete the post
    await Post.findByIdAndDelete(postId);

    // Update user posts count
    await User.findByIdAndUpdate(userId, {
      $inc: { postsCount: -1 },
    });

    // Delete related notifications
    await Notification.deleteMany({ post: postId });

    res.json({
      success: true,
      message: "Post deleted successfully",
    });
  } catch (error) {
    console.error("Delete post error:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting post",
    });
  }
});

// POST /api/posts/:postId/like
router.post("/:postId/like", async (req, res) => {
  try {
    const { postId } = req.params;
    const userId = req.user._id;

    const post = await Post.findById(postId).populate("user", "username");
    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    // Check if already liked
    if (post.likes.includes(userId)) {
      return res.status(400).json({
        success: false,
        message: "Post already liked",
      });
    }

    // Add like
    await Post.findByIdAndUpdate(postId, {
      $push: { likes: userId },
      $inc: { likesCount: 1 },
    });

    // Create notification (if not own post)
    if (post.user._id.toString() !== userId.toString()) {
      const notification = new Notification({
        recipient: post.user._id,
        sender: userId,
        type: "like",
        post: postId,
        message: `${req.user.username} liked your post`,
      });
      await notification.save();

      // Send real-time notification
      const io = req.app.get("io");
      const connectedUsers = req.app.get("connectedUsers");

      if (connectedUsers.has(post.user._id.toString())) {
        io.to(connectedUsers.get(post.user._id.toString())).emit(
          "notification",
          {
            type: "like",
            message: `${req.user.username} liked your post`,
            post: {
              id: post._id,
              content: post.content.substring(0, 50) + "...",
            },
            sender: {
              id: req.user._id,
              username: req.user.username,
              profilePicture: req.user.profilePicture,
            },
          }
        );
      }
    }

    res.json({
      success: true,
      message: "Post liked successfully",
    });
  } catch (error) {
    console.error("Like post error:", error);
    res.status(500).json({
      success: false,
      message: "Error liking post",
    });
  }
});

// DELETE /api/posts/:postId/unlike
router.delete("/:postId/unlike", async (req, res) => {
  try {
    const { postId } = req.params;
    const userId = req.user._id;

    const post = await Post.findById(postId);
    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    // Check if not liked
    if (!post.likes.includes(userId)) {
      return res.status(400).json({
        success: false,
        message: "Post not liked",
      });
    }

    // Remove like
    await Post.findByIdAndUpdate(postId, {
      $pull: { likes: userId },
      $inc: { likesCount: -1 },
    });

    res.json({
      success: true,
      message: "Post unliked successfully",
    });
  } catch (error) {
    console.error("Unlike post error:", error);
    res.status(500).json({
      success: false,
      message: "Error unliking post",
    });
  }
});

// POST /api/posts/:postId/comment
router.post(
  "/:postId/comment",
  [
    body("content")
      .isLength({ min: 1, max: 500 })
      .trim()
      .withMessage("Comment must be between 1-500 characters"),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const { postId } = req.params;
      const { content } = req.body;
      const userId = req.user._id;

      const post = await Post.findById(postId).populate("user", "username");
      if (!post) {
        return res.status(404).json({
          success: false,
          message: "Post not found",
        });
      }

      // Moderate content
      const contentModeration = moderateContent(content);
      if (!contentModeration.isClean) {
        return res.status(400).json({
          success: false,
          message: "Comment contains inappropriate content",
        });
      }

      // Add comment
      const comment = {
        user: userId,
        content: contentModeration.cleanText,
        likes: [],
        likesCount: 0,
        replies: [],
      };

      await Post.findByIdAndUpdate(postId, {
        $push: { comments: comment },
        $inc: { commentsCount: 1 },
      });

      // Get updated post with populated comment
      const updatedPost = await Post.findById(postId).populate(
        "comments.user",
        "username fullName profilePicture"
      );

      const newComment = updatedPost.comments[updatedPost.comments.length - 1];

      // Create notification (if not own post)
      if (post.user._id.toString() !== userId.toString()) {
        const notification = new Notification({
          recipient: post.user._id,
          sender: userId,
          type: "comment",
          post: postId,
          comment: newComment._id,
          message: `${req.user.username} commented on your post`,
        });
        await notification.save();

        // Send real-time notification
        const io = req.app.get("io");
        const connectedUsers = req.app.get("connectedUsers");

        if (connectedUsers.has(post.user._id.toString())) {
          io.to(connectedUsers.get(post.user._id.toString())).emit(
            "notification",
            {
              type: "comment",
              message: `${req.user.username} commented on your post`,
              post: {
                id: post._id,
                content: post.content.substring(0, 50) + "...",
              },
              sender: {
                id: req.user._id,
                username: req.user.username,
                profilePicture: req.user.profilePicture,
              },
            }
          );
        }
      }

      res.status(201).json({
        success: true,
        message: "Comment added successfully",
        data: { comment: newComment },
      });
    } catch (error) {
      console.error("Add comment error:", error);
      res.status(500).json({
        success: false,
        message: "Error adding comment",
      });
    }
  }
);

// POST /api/posts/:postId/comment/:commentId/reply
router.post(
  "/:postId/comment/:commentId/reply",
  [
    body("content")
      .isLength({ min: 1, max: 500 })
      .trim()
      .withMessage("Reply must be between 1-500 characters"),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const { postId, commentId } = req.params;
      const { content } = req.body;
      const userId = req.user._id;

      const post = await Post.findById(postId);
      if (!post) {
        return res.status(404).json({
          success: false,
          message: "Post not found",
        });
      }

      const comment = post.comments.id(commentId);
      if (!comment) {
        return res.status(404).json({
          success: false,
          message: "Comment not found",
        });
      }

      // Moderate content
      const contentModeration = moderateContent(content);
      if (!contentModeration.isClean) {
        return res.status(400).json({
          success: false,
          message: "Reply contains inappropriate content",
        });
      }

      // Add reply
      const reply = {
        user: userId,
        content: contentModeration.cleanText,
        likes: [],
        likesCount: 0,
      };

      comment.replies.push(reply);
      await post.save();

      // Get updated post with populated reply
      await post.populate(
        "comments.replies.user",
        "username fullName profilePicture"
      );
      const newReply = comment.replies[comment.replies.length - 1];

      res.status(201).json({
        success: true,
        message: "Reply added successfully",
        data: { reply: newReply },
      });
    } catch (error) {
      console.error("Add reply error:", error);
      res.status(500).json({
        success: false,
        message: "Error adding reply",
      });
    }
  }
);

// POST /api/posts/:postId/comment/:commentId/like
router.post("/:postId/comment/:commentId/like", async (req, res) => {
  try {
    const { postId, commentId } = req.params;
    const userId = req.user._id;

    const post = await Post.findById(postId);
    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    const comment = post.comments.id(commentId);
    if (!comment) {
      return res.status(404).json({
        success: false,
        message: "Comment not found",
      });
    }

    // Check if already liked
    if (comment.likes.includes(userId)) {
      return res.status(400).json({
        success: false,
        message: "Comment already liked",
      });
    }

    // Add like
    comment.likes.push(userId);
    comment.likesCount += 1;
    await post.save();

    res.json({
      success: true,
      message: "Comment liked successfully",
    });
  } catch (error) {
    console.error("Like comment error:", error);
    res.status(500).json({
      success: false,
      message: "Error liking comment",
    });
  }
});

// POST /api/posts/:postId/share
router.post("/:postId/share", async (req, res) => {
  try {
    const { postId } = req.params;
    const userId = req.user._id;

    const post = await Post.findById(postId).populate("user", "username");
    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    // Check if already shared
    const existingShare = post.shares.find(
      (share) => share.user.toString() === userId.toString()
    );

    if (existingShare) {
      return res.status(400).json({
        success: false,
        message: "Post already shared",
      });
    }

    // Add share
    await Post.findByIdAndUpdate(postId, {
      $push: { shares: { user: userId } },
      $inc: { sharesCount: 1 },
    });

    // Create notification (if not own post)
    if (post.user._id.toString() !== userId.toString()) {
      const notification = new Notification({
        recipient: post.user._id,
        sender: userId,
        type: "share",
        post: postId,
        message: `${req.user.username} shared your post`,
      });
      await notification.save();

      // Send real-time notification
      const io = req.app.get("io");
      const connectedUsers = req.app.get("connectedUsers");

      if (connectedUsers.has(post.user._id.toString())) {
        io.to(connectedUsers.get(post.user._id.toString())).emit(
          "notification",
          {
            type: "share",
            message: `${req.user.username} shared your post`,
            post: {
              id: post._id,
              content: post.content.substring(0, 50) + "...",
            },
            sender: {
              id: req.user._id,
              username: req.user.username,
              profilePicture: req.user.profilePicture,
            },
          }
        );
      }
    }

    res.json({
      success: true,
      message: "Post shared successfully",
    });
  } catch (error) {
    console.error("Share post error:", error);
    res.status(500).json({
      success: false,
      message: "Error sharing post",
    });
  }
});

// POST /api/posts/:postId/report
router.post(
  "/:postId/report",
  [
    body("reason")
      .isIn([
        "spam",
        "harassment",
        "hate_speech",
        "violence",
        "nudity",
        "fake_news",
        "other",
      ])
      .withMessage("Invalid report reason"),
    body("description").optional().isLength({ max: 500 }).trim(),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: errors.array(),
        });
      }

      const { postId } = req.params;
      const { reason, description } = req.body;
      const userId = req.user._id;

      const post = await Post.findById(postId);
      if (!post) {
        return res.status(404).json({
          success: false,
          message: "Post not found",
        });
      }

      // Check if user already reported this post
      const existingReport = await Report.findOne({
        reporter: userId,
        reportedPost: postId,
      });

      if (existingReport) {
        return res.status(400).json({
          success: false,
          message: "You have already reported this post",
        });
      }

      // Create report
      const report = new Report({
        reporter: userId,
        reportedUser: post.user,
        reportedPost: postId,
        reason,
        description,
      });

      await report.save();

      res.json({
        success: true,
        message: "Post reported successfully. We will review it soon.",
      });
    } catch (error) {
      console.error("Report post error:", error);
      res.status(500).json({
        success: false,
        message: "Error reporting post",
      });
    }
  }
);

// GET /api/posts/hashtag/:hashtag
router.get("/hashtag/:hashtag", async (req, res) => {
  try {
    const { hashtag } = req.params;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const hashtagWithHash = hashtag.startsWith("#") ? hashtag : `#${hashtag}`;

    const posts = await Post.find({
      hashtags: hashtagWithHash.toLowerCase(),
      visibility: "public",
    })
      .populate("user", "username fullName profilePicture isVerified")
      .populate("comments.user", "username fullName profilePicture")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const totalCount = await Post.countDocuments({
      hashtags: hashtagWithHash.toLowerCase(),
      visibility: "public",
    });

    res.json({
      success: true,
      data: {
        hashtag: hashtagWithHash,
        posts,
        totalCount,
        page,
        limit,
        totalPages: Math.ceil(totalCount / limit),
      },
    });
  } catch (error) {
    console.error("Get hashtag posts error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching hashtag posts",
    });
  }
});

module.exports = router;
