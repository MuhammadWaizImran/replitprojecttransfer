import { Router } from "express"
import { generateImageBuffer } from "@workspace/integrations-openai-ai-server/image"

const router = Router()

router.post("/api/image/generate", async (req, res) => {
  try {
    const { prompt } = req.body as { prompt: string }
    if (!prompt?.trim()) {
      res.status(400).json({ error: "prompt is required" })
      return
    }

    const buffer = await generateImageBuffer(prompt.trim(), "1024x1024")
    const base64 = buffer.toString("base64")
    res.json({ imageUrl: `data:image/png;base64,${base64}` })
  } catch (err) {
    console.error("Image generation error:", err)
    res.status(500).json({ error: "Image generation failed. Please try again." })
  }
})

export default router
