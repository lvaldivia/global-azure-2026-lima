# Intelligent NPC with Azure OpenAI

A conversational NPC built with **Phaser 3**, **Azure Functions**, **Azure OpenAI (gpt-4o)** and **Cosmos DB**. The character remembers conversation history per player and responds in real time directly from the browser.

---

## Architecture

```
Phaser (browser)
       │
       │  POST /api/npc
       │  { input, sessionId }
       ▼
Azure Function  ──── 1. Read history ────►  Cosmos DB
(your-function) ◄─── 4. Save + respond ───  (npc-db / memory)
       │
       │  2. Build context
       │  system prompt + history + new input
       ▼
Azure OpenAI (gpt-4o)
       │
       │  3. Returns NPC reply
       ▼
Azure Function  ──► { text, audio_url } ──► Phaser
```

**Every request follows 5 steps inside the Function:**

1. Validate that `input` is not empty
2. Read conversation history from Cosmos DB using `sessionId`
3. Build the full context: system prompt + history + new player message
4. Call Azure OpenAI gpt-4o with that context
5. Save the new exchange in Cosmos DB (limited to last 20 messages) and return the response

---

## Repository Structure

```
DEMO/
├── azure/                    # Azure Function — serverless backend
│   ├── npc/
│   │   ├── function.json     # HTTP trigger config (POST, anonymous auth)
│   │   └── index.js          # NPC logic: reads Cosmos, calls OpenAI, saves memory
│   ├── host.json             # Azure Functions runtime config
│   ├── package.json          # Backend dependencies (openai, @azure/cosmos)
│   ├── package-lock.json     # Locked dependency versions
│   └── .gitignore            # Excludes node_modules and local.settings.json
├── src/
│   ├── index.js              # Phaser game — main scene, dialog UI, animations
│   └── npc.png               # NPC spritesheet (512x512 frames)
├── public/
│   └── index.html            # Base HTML that loads the game
├── Dockerfile                # Container for the frontend
├── docker-compose.yml        # Local orchestration
├── webpack.config.js         # Frontend bundler config
└── package.json              # Frontend dependencies (phaser)
```

---

## Prerequisites

- [Node.js 20+](https://nodejs.org)
- [Azure CLI](https://docs.microsoft.com/en-us/cli/azure/install-azure-cli)
- [Azure Functions Core Tools v4](https://docs.microsoft.com/en-us/azure/azure-functions/functions-run-local)
- An active Azure subscription

---

## Step-by-Step Azure Setup

### 1. Login to Azure

```bash
az login
```

### 2. Create a Resource Group

All resources will live inside this group. Think of it as a project folder in Azure.

```bash
az group create \
  --name <your-resource-group> \
  --location eastus
```

### 3. Create Azure OpenAI Resource

This is the AI brain of the NPC. It hosts the gpt-4o model that generates the NPC responses.

```bash
az cognitiveservices account create \
  --name <your-openai-resource> \
  --resource-group <your-resource-group> \
  --kind AIServices \
  --sku S0 \
  --location eastus
```

Get your **endpoint** and **key**:

```bash
az cognitiveservices account show \
  --name <your-openai-resource> \
  --resource-group <your-resource-group> \
  --query "properties.endpoint" \
  --output tsv

az cognitiveservices account keys list \
  --name <your-openai-resource> \
  --resource-group <your-resource-group> \
  --query "key1" \
  --output tsv
```

> **Important:** After creating the resource, go to [Azure AI Foundry portal](https://ai.azure.com) → your project → **Models + endpoints** → **Deploy model** → select **gpt-4o** → set deployment name to `gpt-4o`.

### 4. Create Cosmos DB

This is the persistent memory of the NPC. It stores conversation history per player using a `sessionId`.

```bash
az cosmosdb create \
  --name <your-cosmos-account> \
  --resource-group <your-resource-group> \
  --kind GlobalDocumentDB

az cosmosdb sql database create \
  --account-name <your-cosmos-account> \
  --resource-group <your-resource-group> \
  --name npc-db

az cosmosdb sql container create \
  --account-name <your-cosmos-account> \
  --resource-group <your-resource-group> \
  --database-name npc-db \
  --name memory \
  --partition-key-path /id
```

Get the connection string:

```bash
az cosmosdb keys list \
  --name <your-cosmos-account> \
  --resource-group <your-resource-group> \
  --type connection-strings \
  --query "connectionStrings[0].connectionString" \
  --output tsv
```

### 5. Create Storage Account

Required by Azure Functions to store deployment artifacts.

```bash
az storage account create \
  --name <your-storage-account> \
  --resource-group <your-resource-group> \
  --sku Standard_LRS
```

### 6. Create Azure Function App

This is the serverless backend that orchestrates everything — receives requests from Phaser, reads/writes Cosmos DB, and calls Azure OpenAI.

```bash
az functionapp create \
  --name <your-function-app> \
  --resource-group <your-resource-group> \
  --storage-account <your-storage-account> \
  --consumption-plan-location eastus \
  --runtime node \
  --runtime-version 20 \
  --functions-version 4
```

### 7. Configure Environment Variables

```bash
az functionapp config appsettings set \
  --name <your-function-app> \
  --resource-group <your-resource-group> \
  --settings \
    AZURE_OPENAI_ENDPOINT="<your-openai-endpoint>" \
    AZURE_OPENAI_KEY="<your-openai-key>" \
    AZURE_OPENAI_DEPLOYMENT="gpt-4o" \
    COSMOS_CONNECTION="<your-cosmos-connection-string>"
```

### 8. Enable CORS

Allow the browser game to call the Function from any origin.

```bash
az functionapp cors add \
  --name <your-function-app> \
  --resource-group <your-resource-group> \
  --allowed-origins "*"
```

### 9. Deploy the Function

```bash
cd azure
npm install
func azure functionapp publish <your-function-app> --javascript
```

After a successful deploy you will see:

```
Functions in <your-function-app>:
    npc - [httpTrigger]
        Invoke url: https://<your-function-app>.azurewebsites.net/api/npc
```

---

## Test the API

```bash
curl -X POST https://<your-function-app>.azurewebsites.net/api/npc \
  -H "Content-Type: application/json" \
  -d '{"input": "I want to be a hero, train me", "sessionId": "player-1"}'
```

Expected response:

```json
{
  "text": "Wanting is not enough. Show me what you can do first.",
  "audio_url": ""
}
```

---

## Connecting Phaser to the Function

In `src/index.js`, update the `ask()` method:

```javascript
const res = await fetch("https://<your-function-app>.azurewebsites.net/api/npc", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    input: playerMsg,
    sessionId: "player-1"
  })
});

const data = await res.json();
this.dialog.setText(data.text);
```

---

## Running Locally (Frontend)

```bash
npm install
npm run dev
```

Game available at `http://localhost:8080`.

---

## Environment Variables Reference

| Variable | Description |
|---|---|
| `AZURE_OPENAI_ENDPOINT` | Azure OpenAI resource endpoint URL |
| `AZURE_OPENAI_KEY` | API key for Azure OpenAI |
| `AZURE_OPENAI_DEPLOYMENT` | Deployment name (e.g. `gpt-4o`) |
| `COSMOS_CONNECTION` | Cosmos DB full connection string |

---

## How Memory Works

Each player is identified by a `sessionId`. The Function stores a document in Cosmos DB:

```json
{
  "id": "player-1",
  "history": [
    { "role": "user", "content": "I want to be a hero" },
    { "role": "assistant", "content": "Wanting is not enough." }
  ]
}
```

History is capped at **20 messages**. When the limit is reached, the oldest messages are dropped automatically.

---

## NPC Personality (System Prompt)

Defined in `azure/npc/index.js`:

```javascript
{
  role: "system",
  content: `You are [NPC Name], a demanding and wise sensei in a world of heroes.
You speak in short, direct sentences.
You use training and perseverance analogies.
You remember everything the player has told you before.
You never break character.
Maximum 3 sentences per response.`
}
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Game engine | Phaser 3 |
| Frontend bundler | Webpack 5 |
| Serverless backend | Azure Functions v4 (Node.js 20) |
| AI model | Azure OpenAI — gpt-4o |
| Persistent memory | Azure Cosmos DB (NoSQL) |
| Containerization | Docker + Docker Compose |
