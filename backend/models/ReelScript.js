import mongoose from 'mongoose';

const reelSubSchema = new mongoose.Schema(
  {
    shortcode: { type: String, index: true },
    url: String,
    fileName: String,
    fileSizeMB: String,
    aiStatus: String,
    aiAnalysis: String,
  },
  { _id: false }
);

const reelScriptSchema = new mongoose.Schema(
  {
    igUser: { type: String, default: 'default', index: true },
    id: { type: mongoose.Schema.Types.Mixed },
    sender: { type: String, default: '' },
    text: { type: String, default: '' },
    time: String,
    timestamp: { type: Number, default: () => Date.now(), index: true },
    hasReel: { type: Boolean, default: false },
    reel: { type: reelSubSchema, default: undefined },
  },
  { timestamps: true }
);

reelScriptSchema.index(
  { igUser: 1, 'reel.shortcode': 1 },
  { unique: true, partialFilterExpression: { 'reel.shortcode': { $exists: true, $type: 'string' } } }
);

const ReelScript = mongoose.models.ReelScript || mongoose.model('ReelScript', reelScriptSchema);

export default ReelScript;
