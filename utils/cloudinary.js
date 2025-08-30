const cloudinary = require("cloudinary").v2;
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const multer = require("multer");

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const storage = new CloudinaryStorage({
  cloudinary: cloudinary,
  params: async (req, file) => {
    let folder = "social-media/posts";
    let allowedFormats = ["jpg", "jpeg", "png", "gif", "mp4", "mov", "avi"];

    if (req.route.path.includes("profile")) {
      folder = "social-media/profiles";
      allowedFormats = ["jpg", "jpeg", "png"];
    }

    return {
      folder: folder,
      allowed_formats: allowedFormats,
      public_id: `${Date.now()}-${Math.round(Math.random() * 1e9)}`,
      resource_type: file.mimetype.startsWith("video/") ? "video" : "image",
    };
  },
});

const upload = multer({
  storage: storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = /jpeg|jpg|png|gif|mp4|mov|avi|webm/;
    const extname = allowedTypes.test(file.originalname.toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);

    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only images and videos are allowed."));
    }
  },
});

module.exports = { upload, cloudinary };
