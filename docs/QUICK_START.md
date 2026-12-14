# Lyra Quick Start Guide

## 🎤 Voice Mode Commands

### Starting Lyrr
```powershell
cd <your Lyra folder>
python -m engine.core.main
```

### Push-to-talk (there is no wake word)
**Hold Right Ctrl, talk, then let go.**

1. Hold **Right Ctrl** (the island shows "Listening")
2. Say your command, for example **"Open Spotify"**
3. Release the key: Lyra answers

Nothing is listening in the background, so there is nothing to wake up.

### Example Conversation
```
You: [hold Right Ctrl] "Open Spotify"
Lyra: "Opening Spotify."
```

### Starting a command with her name (optional)
A command may still begin with the name ("Hey Lyra, what time is it?"); the name is simply ignored.
```
You: [hold Right Ctrl] "Hey Lyra, what time is it?"
Lyra: [responds immediately]
```

---

## 🔄 Switching Modes

### Voice → Text Mode
**Option 1 (Voice):** Say **"switch to text mode"** or **"change to typing mode"**
**Option 2 (Keyboard):** Press `Ctrl+T`

### Text → Voice Mode
**Option 1 (Text):** Type `/voice` and press Enter
**Option 2 (Keyboard):** Press `Ctrl+T`

---

## 💬 Text Mode Commands

In text mode, just type commands directly:
```
> open spotify
> what time is it
> /voice  (to switch back)
> /exit   (to quit)
```

---

## ⚠️ Troubleshooting

### "I keep talking but nothing happens"
**Problem:** You did not hold the push-to-talk key while talking
**Solution:** Hold **Right Ctrl** the whole time you speak, then release it

### "Lyra hears me but ignores me"
**Problem:** The speech was too short or unclear, or the wrong microphone is selected
**Solution:** Speak a bit longer and clearer, and check the microphone in Settings > Voice

### "How do I know if Lyra is listening?"
Check the console or the island:
- `Listening...` = Lyra is recording while you hold Right Ctrl

---

## 🎯 Common Commands

### Safe Commands (Execute Immediately)
- "Open Spotify/Discord/Chrome/etc"
- "What time is it?"
- "Volume up/down"
- "Take a screenshot"
- "Lock the screen"
- "What's my CPU usage?"

### Confirm First (Asks Permission)
- "Shut down the computer" → Lyrr asks: "Are you sure?"
- "Delete [file/folder]" → Lyrr asks for confirmation
- "Rename [file]" → Lyrr asks for confirmation

### Mode Control
- "Switch to text mode" → Switches to typing
- "Go to sleep" / "Standby" → Leaves voice mode and goes back to idle
- "Goodbye forever" → Exits Lyrr

---

## 🔑 Environment Setup

Your Groq API key should be set as an environment variable:
```
setx GROQ_API_KEY "your-key-here"
```

This enables:
- Chat/conversation features
- LLM-powered command correction
- Web search integration (if Tavily key also set)

---

## 📝 Quick Tips

1. **Speak clearly** - Whisper STT is accurate but needs clear audio
2. **Hold the key** - Keep Right Ctrl down until you finish speaking
3. **Start with the command** - "Open Spotify" is enough, no name needed
4. **Permission prompts** - Say "yes" or "no" clearly when asked
5. **Mode switching** - Use voice commands or Ctrl+T anytime

---

## 🚀 What's Next?

**Phase 1: Shortcuts** is coming next!

You'll be able to create custom voice shortcuts like:
- "Get me ready for work" → Opens Spotify, VS Code, Chrome, work folder, sets volume
- "Gaming mode" → Launches games, Discord, sets RGB, adjusts volume
- "Study mode" → Opens focus apps, starts timer, blocks distractions

Stay tuned! 🎯
