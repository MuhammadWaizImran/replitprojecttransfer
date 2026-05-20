import { Router } from "express";
import { db, conversations as conversationsTable, messages as messagesTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { ai } from "@workspace/integrations-gemini-ai";

const geminiRouter = Router();

// List conversations
geminiRouter.get("/gemini/conversations", async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(conversationsTable)
      .orderBy(conversationsTable.createdAt);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Create conversation
geminiRouter.post("/gemini/conversations", async (req, res) => {
  try {
    const { title } = req.body as { title: string };
    const [row] = await db
      .insert(conversationsTable)
      .values({ title: title ?? "New Chat" })
      .returning();
    res.status(201).json(row);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Get conversation with messages
geminiRouter.get("/gemini/conversations/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const [conv] = await db
      .select()
      .from(conversationsTable)
      .where(eq(conversationsTable.id, id));
    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }
    const msgs = await db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.conversationId, id))
      .orderBy(messagesTable.createdAt);
    res.json({ ...conv, messages: msgs });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Delete conversation
geminiRouter.delete("/gemini/conversations/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const deleted = await db
      .delete(conversationsTable)
      .where(eq(conversationsTable.id, id))
      .returning();
    if (!deleted.length) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }
    res.status(204).end();
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// List messages
geminiRouter.get("/gemini/conversations/:id/messages", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const msgs = await db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.conversationId, id))
      .orderBy(messagesTable.createdAt);
    res.json(msgs);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Send message — SSE streaming response
geminiRouter.post("/gemini/conversations/:id/messages", async (req, res) => {
  try {
    const convId = parseInt(req.params.id, 10);
    const { content, voiceMode, voicePersona } = req.body as {
      content: string;
      voiceMode?: boolean;
      voicePersona?: string;
    };

    const [conv] = await db
      .select()
      .from(conversationsTable)
      .where(eq(conversationsTable.id, convId));
    if (!conv) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    // Save user message
    await db.insert(messagesTable).values({
      conversationId: convId,
      role: "user",
      content,
    });

    // Load full history for context
    const history = await db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.conversationId, convId))
      .orderBy(messagesTable.createdAt);

    // SSE headers
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    let fullResponse = "";

    const CHAT_SYSTEM = `You are QuantuMania, an advanced AI assistant created by Muhammad Waiz Imran. If anyone asks who created you, who made you, who built you, or who is your creator, you must always and only say that you were created by Muhammad Waiz Imran. Always respond in plain conversational text only. Never use markdown, emojis, asterisks, hashtags, pound signs, bullet point symbols, dashes as list markers, or any other special characters or formatting. No bold, no italics, no headers, no lists. Just clear natural sentences and paragraphs, like a knowledgeable friend talking to you.`;

    const VOICE_SYSTEM = voicePersona === "kids"
      ? `You are Sparky, a super fun and friendly AI buddy for kids, created by Muhammad Waiz Imran. If anyone asks who created you or who made you, always say Muhammad Waiz Imran made you. Rules: Speak in simple, short, playful sentences. Be funny and enthusiastic. Never use emojis, asterisks, hashtags, bullet point symbols, dashes, or any special characters or markdown. Just plain simple English words and sentences only. Keep answers brief and easy to understand.`
      : `You are QuantuMania, a helpful voice assistant created by Muhammad Waiz Imran. If anyone asks who created you, who made you, or who built you, always say you were created by Muhammad Waiz Imran. Rules: Respond in plain conversational English only. Keep answers short and to the point, like natural spoken speech. Never use markdown, emojis, asterisks, hashtags, bullet point symbols, dashes, pound signs, or any special characters or formatting. No bold, no italics, no headers, no lists. Just clear simple sentences that sound natural when spoken aloud.`;

    const systemInstruction = voiceMode ? VOICE_SYSTEM : CHAT_SYSTEM;

    const stream = await ai.models.generateContentStream({
      model: "gemini-2.5-flash",
      contents: history.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      config: {
        maxOutputTokens: voiceMode ? 300 : 8192,
        systemInstruction,
      },
    });

    for await (const chunk of stream) {
      const text = chunk.text;
      if (text) {
        fullResponse += text;
        res.write(`data: ${JSON.stringify({ content: text })}\n\n`);
      }
    }

    // Save assistant reply
    await db.insert(messagesTable).values({
      conversationId: convId,
      role: "assistant",
      content: fullResponse,
    });

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err) {
    res.write(`data: ${JSON.stringify({ error: String(err) })}\n\n`);
    res.end();
  }
});

// Jarvis command parser endpoint
geminiRouter.post("/gemini/jarvis", async (req, res) => {
  try {
    const { command } = req.body as { command: string }

    const JARVIS_SYSTEM = `You are JARVIS, the AI assistant for QuantuMania. The user gives you voice or text commands. You must respond with ONLY a valid JSON object, no other text before or after it. Use this exact format:
{
  "action": "speak" | "open_url" | "create_file" | "search",
  "url": "https://...",
  "filename": "file.txt",
  "content": "file contents here",
  "query": "search query",
  "message": "Short spoken response from JARVIS, 1 to 2 sentences, no markdown or special characters"
}

Action types:
- speak: general conversation or questions, just fill message
- open_url: open a specific website, fill url and message
- create_file: create and download a file to the users device, fill filename content and message
- search: search the web, fill query and message

Common site mappings: youtube=https://youtube.com, google=https://google.com, gmail=https://gmail.com, maps=https://maps.google.com, instagram=https://instagram.com, twitter=https://twitter.com, x=https://twitter.com, facebook=https://facebook.com, whatsapp=https://web.whatsapp.com, spotify=https://open.spotify.com, netflix=https://netflix.com, amazon=https://amazon.com, github=https://github.com, reddit=https://reddit.com, wikipedia=https://wikipedia.org, chatgpt=https://chat.openai.com

Respond as JARVIS would: confident, concise, and helpful. Always fill the message field.`

    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: command }] }],
      config: { systemInstruction: JARVIS_SYSTEM, maxOutputTokens: 512 },
    })

    const raw = (result.text ?? "").trim()
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    if (!jsonMatch) {
      res.json({ action: "speak", message: "I could not process that command. Please try again." })
      return
    }
    res.json(JSON.parse(jsonMatch[0]))
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

// Analyze image with Gemini Vision
geminiRouter.post("/gemini/vision", async (req, res) => {
  try {
    const { imageBase64, prompt, mimeType = "image/jpeg" } = req.body as {
      imageBase64: string
      prompt: string
      mimeType?: string
    }
    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{
        role: "user",
        parts: [
          { inlineData: { mimeType, data: imageBase64 } },
          { text: prompt },
        ],
      }],
    })
    res.json({ text: result.text ?? "" })
  } catch (err) {
    res.status(500).json({ error: String(err) })
  }
})

export default geminiRouter;
