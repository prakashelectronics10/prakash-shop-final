const express = require("express");
const rateLimit = require("express-rate-limit");
const { chatWithScienceAI, scienceAIFavicon, scienceAIHealth } = require("../controllers/scienceAIController");

const { transcribePulseVoice } = require("../controllers/pulseVoiceTranscriptionController");
const router = express.Router();
const voiceLimiter = rateLimit({
  windowMs: 60 * 1000,
  // Allow repeated on-demand checkpoints, with a bounded per-IP request budget.
  limit: 12,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});
const faviconLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

// Science AI chat endpoint
router.post("/chat", chatWithScienceAI);
router.post("/transcribe", voiceLimiter, transcribePulseVoice);

// Health check for Science AI
router.get("/health", scienceAIHealth);
router.get("/favicon", faviconLimiter, scienceAIFavicon);

module.exports = router;
