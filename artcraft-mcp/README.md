# artcraft-mcp

Serveur MCP distant (Streamable HTTP, sans état) qui expose l'API Omni d'ArtCraft à Claude.

Outils : `generate_video`, `generate_image`, `get_job_status`.

## Variables d'environnement (Vercel)

| Nom | Valeur |
|---|---|
| `ARTCRAFT_API_KEY` | clé `artcraft_api_…` (type Sensitive) |
| `MCP_SECRET` | chaîne aléatoire longue, sert de mot de passe dans l'URL |
| `ARTCRAFT_BASE_URL` | optionnel, défaut `https://api.storyteller.ai` |

## URL du connecteur

`https://<domaine-vercel>/mcp/<MCP_SECRET>` — toute autre URL renvoie 404.
Ne partage pas cette URL : elle donne accès à tes crédits ArtCraft.
