const { AzureOpenAI } = require("openai");
const { CosmosClient } = require("@azure/cosmos");

const openai = new AzureOpenAI({
  endpoint: process.env.AZURE_OPENAI_ENDPOINT,
  apiKey: process.env.AZURE_OPENAI_KEY,
  apiVersion: "2024-12-01-preview",
  deployment: process.env.AZURE_OPENAI_DEPLOYMENT,
});

const cosmos = new CosmosClient(process.env.COSMOS_CONNECTION);
const container = cosmos.database("npc-db").container("memory");

module.exports = async function (context, req) {

  context.res = {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  };

  if (req.method === "OPTIONS") {
    context.res.status = 200;
    context.res.body = "";
    return;
  }

  try {
    const { input, sessionId = "default" } = req.body;

    if (!input) {
      context.res.status = 400;
      context.res.body = { error: "Falta el campo input" };
      return;
    }

    // 1. Recuperar memoria de Cosmos DB
    let history = [];
    try {
      const { resource } = await container.item(sessionId, sessionId).read();
      if (resource?.history) history = resource.history;
    } catch (e) {
      // Primera vez — no existe todavía, arranca vacío
    }

    // 2. Llamar a Azure OpenAI con historial
    const messages = [
      {
        role: "system",
        content: `Eres Kai Mori, un sensei exigente y sabio en un mundo de héroes.
Hablas con frases cortas y directas.
Usas analogías de entrenamiento y superación.
Recuerdas todo lo que el jugador te ha dicho antes.
Nunca rompes el personaje.
Máximo 3 oraciones por respuesta.`
      },
      ...history,
      { role: "user", content: input }
    ];

    const result = await openai.chat.completions.create({
      messages,
      max_tokens: 200
    });

    const reply = result.choices[0].message.content;

    // 3. Guardar memoria en Cosmos DB
    history.push({ role: "user", content: input });
    history.push({ role: "assistant", content: reply });

    // Limita a los últimos 20 mensajes para no crecer infinito
    if (history.length > 20) history = history.slice(-20);

    await container.items.upsert({
      id: sessionId,
      history: history
    });

    // 4. Responder
    context.res.status = 200;
    context.res.body = { text: reply, audio_url: "" };

  } catch (err) {
    context.log.error("Error:", err.message);
    context.res.status = 500;
    context.res.body = { error: err.message };
  }
};