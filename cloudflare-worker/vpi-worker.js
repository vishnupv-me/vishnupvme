// Standalone Free Cloudflare Worker AI Proxy (Optional if using GitHub Pages without Node.js)
// Add secret GEMINI_API_KEY or GROQ_API_KEY in Cloudflare Workers settings.
export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    try {
      const { message, history = [], systemPrompt = "" } = await request.json();
      if (env.GEMINI_API_KEY) {
        const contents = [
          ...history.slice(-10).map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.text || "") }] })),
          { role: "user", parts: [{ text: String(message || "") }] }
        ];
        const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + env.GEMINI_API_KEY, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents })
        });
        const d = await r.json();
        const reply = d?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!reply) throw new Error(d?.error?.message || "Empty Gemini reply");
        return new Response(JSON.stringify({ reply, provider: "Gemini 2.5" }), { headers: { ...cors, "Content-Type": "application/json" } });
      }
      if (env.GROQ_API_KEY) {
        const messages = [{ role: "system", content: systemPrompt }, ...history.slice(-10).map(m => ({ role: m.role, content: String(m.text || "") })), { role: "user", content: String(message || "") }];
        const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.GROQ_API_KEY },
          body: JSON.stringify({ model: "llama-3.3-70b-versatile", messages })
        });
        const d = await r.json();
        const reply = d?.choices?.[0]?.message?.content;
        if (!reply) throw new Error(d?.error?.message || "Empty Groq reply");
        return new Response(JSON.stringify({ reply, provider: "Groq Llama 3.3" }), { headers: { ...cors, "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ error: "Configure GEMINI_API_KEY or GROQ_API_KEY secret" }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
    }
  }
};
