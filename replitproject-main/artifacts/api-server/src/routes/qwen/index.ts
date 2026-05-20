import { Router } from "express";
import OpenAI from "openai";
import { db, conversations as conversationsTable, messages as messagesTable } from "@workspace/db";
import { eq } from "drizzle-orm";

if (!process.env.QWEN_API) {
  throw new Error("QWEN_API environment variable is required but was not provided.");
}

const qwen = new OpenAI({
  apiKey: process.env.QWEN_API,
  baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
});

const qwenRouter = Router();

// List conversations
qwenRouter.get("/qwen/conversations", async (_req, res) => {
  try {
    const rows = await db.select().from(conversationsTable).orderBy(conversationsTable.createdAt);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// Create conversation
qwenRouter.post("/qwen/conversations", async (req, res) => {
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
qwenRouter.get("/qwen/conversations/:id", async (req, res) => {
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
qwenRouter.delete("/qwen/conversations/:id", async (req, res) => {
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
qwenRouter.get("/qwen/conversations/:id/messages", async (req, res) => {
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
qwenRouter.post("/qwen/conversations/:id/messages", async (req, res) => {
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

    await db.insert(messagesTable).values({ conversationId: convId, role: "user", content });

    const history = await db
      .select()
      .from(messagesTable)
      .where(eq(messagesTable.conversationId, convId))
      .orderBy(messagesTable.createdAt);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    const CHAT_SYSTEM = `You are QuantuMania, an advanced AI assistant created by Muhammad Waiz Imran. If anyone asks who created you, who made you, who built you, or who is your creator, you must always and only say that you were created by Muhammad Waiz Imran. Always respond in plain conversational text only. Never use markdown, emojis, asterisks, hashtags, pound signs, bullet point symbols, dashes as list markers, or any other special characters or formatting. No bold, no italics, no headers, no lists. Just clear natural sentences and paragraphs, like a knowledgeable friend talking to you.`;

    const VOICE_SYSTEM =
      voicePersona === "kids"
        ? `You are Sparky, a super fun and friendly AI buddy for kids, created by Muhammad Waiz Imran. If anyone asks who created you or who made you, always say Muhammad Waiz Imran made you. Rules: Speak in simple, short, playful sentences. Be funny and enthusiastic. Never use emojis, asterisks, hashtags, bullet point symbols, dashes, or any special characters or markdown. Just plain simple English words and sentences only. Keep answers brief and easy to understand.`
        : `You are QuantuMania, a helpful voice assistant created by Muhammad Waiz Imran. If anyone asks who created you, who made you, or who built you, always say you were created by Muhammad Waiz Imran. Rules: Respond in plain conversational English only. Keep answers short and to the point, like natural spoken speech. Never use markdown, emojis, asterisks, hashtags, bullet point symbols, dashes, pound signs, or any special characters or formatting. No bold, no italics, no headers, no lists. Just clear simple sentences that sound natural when spoken aloud.`;

    const systemPrompt = voiceMode ? VOICE_SYSTEM : CHAT_SYSTEM;

    let fullResponse = "";

    const stream = await qwen.chat.completions.create({
      model: voiceMode ? "qwen-turbo" : "qwen-plus",
      max_tokens: voiceMode ? 300 : 8192,
      messages: [
        { role: "system", content: systemPrompt },
        ...history.map((m) => ({
          role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: m.content,
        })),
      ],
      stream: true,
    });

    for await (const chunk of stream) {
      const text = chunk.choices[0]?.delta?.content ?? "";
      if (text) {
        fullResponse += text;
        res.write(`data: ${JSON.stringify({ content: text })}\n\n`);
      }
    }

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

export default qwenRouter;
