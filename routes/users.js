const express = require("express");
const { body, validationResult } = require("express-validator");
const User = require("../models/User");
const Post = require("../models/Post");
const Notification = require("../models/Notification");
const { upload } = require("../utils/cloudinary");

const router = express.Router();

// GET /api/users/profile/:username
router.get("/profile/:username", async (req, res) => {
  try {
    const { username } = req.params;
    const currentUserId = req.user._id;

    const user = await User.findOne({ username })
      .populate("followers", "username fullName profilePicture")
      .populate("following", "username fullName profilePicture");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Check if current user is following this user
    const isFollowing = user.followers.some(
      (follower) => follower._id.toString() === currentUserId.toString()
    );

    // Check if this user follows current user
    const followsMe = user.following.some(
      (following) => following._id.toString() === currentUserId.toString()
    );

    // Get user's posts (respecting privacy settings)
    let posts = [];
    if (
      !user.isPrivate ||
      isFollowing ||
      user._id.toString() === currentUserId.toString()
    ) {
      posts = await Post.find({ user: user._id })
        .populate("user", "username fullName profilePicture")
        .populate("comments.user", "username fullName profilePicture")
        .populate("comments.replies.user", "username fullName profilePicture")
        .sort({ createdAt: -1 })
        .limit(20);
    }

    res.json({
      success: true,
      data: {
        user: {
          ...user.toJSON(),
          isFollowing,
          followsMe,
        },
        posts,
      },
    });
  } catch (error) {
    console.error("Get profile error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching user profile",
    });
  }
});

// PUT /api/users/profile
router.put(
  "/profile",
  [
    body("fullName").optional().isLength({ min: 2, max: 100 }).trim(),
    body("bio").optional().isLength({ max: 150 }).trim(),
    body("isPrivate").optional().isBoolean(),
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

      const { fullName, bio, isPrivate } = req.body;
      const userId = req.user._id;

      const updateFields = {};
      if (fullName !== undefined) updateFields.fullName = fullName;
      if (bio !== undefined) updateFields.bio = bio;
      if (isPrivate !== undefined) updateFields.isPrivate = isPrivate;

      const user = await User.findByIdAndUpdate(userId, updateFields, {
        new: true,
        runValidators: true,
      });

      res.json({
        success: true,
        message: "Profile updated successfully",
        data: { user },
      });
    } catch (error) {
      console.error("Update profile error:", error);
      res.status(500).json({
        success: false,
        message: "Error updating profile",
      });
    }
  }
);

// POST /api/users/upload/profile-picture
router.post(
  "/upload/profile-picture",
  upload.single("profilePicture"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "No image file provided",
        });
      }

      const user = await User.findByIdAndUpdate(
        req.user._id,
        { profilePicture: req.file.path },
        { new: true }
      );

      res.json({
        success: true,
        message: "Profile picture updated successfully",
        data: {
          profilePicture: user.profilePicture,
        },
      });
    } catch (error) {
      console.error("Upload profile picture error:", error);
      res.status(500).json({
        success: false,
        message: "Error uploading profile picture",
      });
    }
  }
);

// POST /api/users/upload/cover-photo
router.post(
  "/upload/cover-photo",
  upload.single("coverPhoto"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "No image file provided",
        });
      }

      const user = await User.findByIdAndUpdate(
        req.user._id,
        { coverPhoto: req.file.path },
        { new: true }
      );

      res.json({
        success: true,
        message: "Cover photo updated successfully",
        data: {
          coverPhoto: user.coverPhoto,
        },
      });
    } catch (error) {
      console.error("Upload cover photo error:", error);
      res.status(500).json({
        success: false,
        message: "Error uploading cover photo",
      });
    }
  }
);

// POST /api/users/follow/:userId
router.post("/follow/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const currentUserId = req.user._id;

    if (userId === currentUserId.toString()) {
      return res.status(400).json({
        success: false,
        message: "You cannot follow yourself",
      });
    }

    const userToFollow = await User.findById(userId);
    if (!userToFollow) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const currentUser = await User.findById(currentUserId);

    // Check if already following
    if (currentUser.following.includes(userId)) {
      return res.status(400).json({
        success: false,
        message: "You are already following this user",
      });
    }

    // Add to following/followers lists
    await User.findByIdAndUpdate(currentUserId, {
      $push: { following: userId },
      $inc: { followingCount: 1 },
    });

    await User.findByIdAndUpdate(userId, {
      $push: { followers: currentUserId },
      $inc: { followersCount: 1 },
    });

    // Create notification
    const notification = new Notification({
      recipient: userId,
      sender: currentUserId,
      type: "follow",
      message: `${currentUser.username} started following you`,
    });
    await notification.save();

    // Send real-time notification
    const io = req.app.get("io");
    const connectedUsers = req.app.get("connectedUsers");

    if (connectedUsers.has(userId)) {
      io.to(connectedUsers.get(userId)).emit("notification", {
        type: "follow",
        message: `${currentUser.username} started following you`,
        sender: {
          id: currentUser._id,
          username: currentUser.username,
          profilePicture: currentUser.profilePicture,
        },
      });
    }

    res.json({
      success: true,
      message: "User followed successfully",
    });
  } catch (error) {
    console.error("Follow user error:", error);
    res.status(500).json({
      success: false,
      message: "Error following user",
    });
  }
});

// DELETE /api/users/unfollow/:userId
router.delete("/unfollow/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const currentUserId = req.user._id;

    if (userId === currentUserId.toString()) {
      return res.status(400).json({
        success: false,
        message: "You cannot unfollow yourself",
      });
    }

    const userToUnfollow = await User.findById(userId);
    if (!userToUnfollow) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const currentUser = await User.findById(currentUserId);

    // Check if not following
    if (!currentUser.following.includes(userId)) {
      return res.status(400).json({
        success: false,
        message: "You are not following this user",
      });
    }

    // Remove from following/followers lists
    await User.findByIdAndUpdate(currentUserId, {
      $pull: { following: userId },
      $inc: { followingCount: -1 },
    });

    await User.findByIdAndUpdate(userId, {
      $pull: { followers: currentUserId },
      $inc: { followersCount: -1 },
    });

    res.json({
      success: true,
      message: "User unfollowed successfully",
    });
  } catch (error) {
    console.error("Unfollow user error:", error);
    res.status(500).json({
      success: false,
      message: "Error unfollowing user",
    });
  }
});

// GET /api/users/followers/:userId
router.get("/followers/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const user = await User.findById(userId).populate({
      path: "followers",
      select: "username fullName profilePicture followersCount",
      options: {
        skip: skip,
        limit: limit,
      },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    res.json({
      success: true,
      data: {
        followers: user.followers,
        totalCount: user.followersCount,
        page,
        limit,
        totalPages: Math.ceil(user.followersCount / limit),
      },
    });
  } catch (error) {
    console.error("Get followers error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching followers",
    });
  }
});

// GET /api/users/following/:userId
router.get("/following/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const user = await User.findById(userId).populate({
      path: "following",
      select: "username fullName profilePicture followersCount",
      options: {
        skip: skip,
        limit: limit,
      },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    res.json({
      success: true,
      data: {
        following: user.following,
        totalCount: user.followingCount,
        page,
        limit,
        totalPages: Math.ceil(user.followingCount / limit),
      },
    });
  } catch (error) {
    console.error("Get following error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching following",
    });
  }
});

// GET /api/users/search
router.get("/search", async (req, res) => {
  try {
    const { q, page = 1, limit = 20 } = req.query;

    if (!q || q.trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: "Search query must be at least 2 characters long",
      });
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const searchRegex = new RegExp(q.trim(), "i");

    const users = await User.find({
      $or: [{ username: searchRegex }, { fullName: searchRegex }],
    })
      .select("username fullName profilePicture bio followersCount")
      .skip(skip)
      .limit(parseInt(limit))
      .sort({ followersCount: -1 });

    const totalCount = await User.countDocuments({
      $or: [{ username: searchRegex }, { fullName: searchRegex }],
    });

    res.json({
      success: true,
      data: {
        users,
        totalCount,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(totalCount / parseInt(limit)),
      },
    });
  } catch (error) {
    console.error("Search users error:", error);
    res.status(500).json({
      success: false,
      message: "Error searching users",
    });
  }
});

module.exports = router;
