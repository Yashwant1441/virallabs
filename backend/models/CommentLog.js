import mongoose from 'mongoose';

const commentLogSchema = new mongoose.Schema(
  {
    igUser: { type: String, default: 'default', index: true },
    commentId: { type: String, index: true },
    username: { type: String, default: '' },
    text: { type: String, default: '' },
    time: String,
    timestamp: { type: mongoose.Schema.Types.Mixed, default: () => Date.now(), index: true },
    reply: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true, strict: false }
);

commentLogSchema.index(
  { igUser: 1, commentId: 1 },
  { unique: true, partialFilterExpression: { commentId: { $exists: true, $type: 'string' } } }
);

const CommentLog = mongoose.models.CommentLog || mongoose.model('CommentLog', commentLogSchema);

export default CommentLog;
