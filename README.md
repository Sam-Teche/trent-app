# Social Media Backend API

A comprehensive social media platform backend built with Node.js, Express, MongoDB, and Socket.io.

## Features

### Authentication & User Management
- User registration with email verification
- JWT-based authentication
- Password reset functionality
- User profiles with bio, profile picture, and cover photo
- Privacy settings (public/private accounts)
- Follow/unfollow system

### Posts & Media
- Create posts with text content and/or media (images/videos)
- Media upload and management via Cloudinary
- Post visibility settings (public, followers-only, private)
- Edit and delete posts
- Content moderation with profanity filtering

### Social Interactions
- Like/unlike posts and comments
- Comment system with nested replies
- Share posts
- Hashtag support
- User mentions with notifications

### Real-time Features
- Live notifications via Socket.io
- Real-time updates for likes, comments, follows

### Feed & Discovery
- Personalized feed algorithm
- Search users by username/name
- Hashtag-based post discovery
- Content reporting system

### Notifications
- Push notifications for interactions
- Email notifications
- Notification history and management

## Tech Stack

- **Backend**: Node.js, Express.js
- **Database**: MongoDB with Mongoose
- **Authentication**: JWT tokens
- **Real-time**: Socket.io
- **File Storage**: Cloudinary
- **Email**: Nodemailer
- **Caching**: Redis
- **Content Moderation**: bad-words library

## Installation

1. Clone the repository
2. Install dependencies:
   ```bash
   npm install
   ```

3. Set up environment variables (see .env example above)

4. Start MongoDB and Redis services

5. Run the application:
   ```bash
   # Development
   npm run dev
   
   # Production
   npm start
   ```

## API Endpoints

### Authentication
- `POST /api/auth/signup` - Register new user
- `POST /api/auth/login` - Login user
- `GET /api/auth/verify-email/:token` - Verify email
- `POST /api/auth/resend-verification` - Resend verification email
- `POST /api/auth/forgot-password` - Request password reset
- `POST /api/auth/reset-password/:token` - Reset password
- `POST /api/auth/logout` - Logout user
- `GET /api/auth/me` - Get current user

### Users
- `GET /api/users/profile/:username` - Get user profile
- `PUT /api/users/profile` - Update profile
- `POST /api/users/upload/profile-picture` - Upload profile picture
- `POST /api/users/upload/cover-photo` - Upload cover photo
- `POST /api/users/follow/:userId` - Follow user
- `DELETE /api/users/unfollow/:userId` - Unfollow user
- `GET /api/users/followers/:userId` - Get user followers
- `GET /api/users/following/:userId` - Get user following
- `GET /api/users/search` - Search users

### Posts
- `POST /api/posts` - Create post
- `GET /api/posts/feed` - Get personalized feed
- `GET /api/posts/:postId` - Get single post
- `PUT /api/posts/:postId` - Update post
- `DELETE /api/posts/:postId` - Delete post
- `POST /api/posts/:postId/like` - Like post
- `DELETE /api/posts/:postId/unlike` - Unlike post
- `POST /api/posts/:postId/comment` - Add comment
- `POST /api/posts/:postId/comment/:commentId/reply` - Reply to comment
- `POST /api/posts/:postId/comment/:commentId/like` - Like comment
- `POST /api/posts/:postId/share` - Share post
- `POST /api/posts/:postId/report` - Report post
- `GET /api/posts/hashtag/:hashtag` - Get posts by hashtag

### Notifications
- `GET /api/notifications` - Get notifications
- `PUT /api/notifications/:id/read` - Mark notification as read
- `PUT /api/notifications/mark-all-read` - Mark all as read
- `DELETE /api/notifications/:id` - Delete notification

## Deployment

### Render Deployment
1. Create a new Web Service on Render
2. Connect your GitHub repository
3. Set build command: `npm install`
4. Set start command: `npm start`
5. Add environment variables in Render dashboard
6. Deploy!

### Environment Variables for Production
Make sure to set all required environment variables:
- `MONGODB_URI` - MongoDB connection string
- `JWT_SECRET` - Secret key for JWT tokens
- `CLOUDINARY_*` - Cloudinary credentials
- `EMAIL_*` - Email service credentials
- `REDIS_URL` - Redis connection URL
- `CLIENT_URL` - Frontend application URL

## License

MIT License
*/error('Auth middleware error:', error);
    return res.status(403).json({ 
      success: false, 
      message: 'Invalid or expired token' 
    });
  }
};

module.exports = { authenticateToken };