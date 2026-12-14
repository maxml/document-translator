section: Trade-offs taken knowingly
replaces: A personal access token for MCP clients, no OAuth

What a probe has shown: a guard of this kind was run on NestJS with each of the three HTTP adapters, with the official MCP client. A request with no token, with an unknown token and with a token of a blocked account got 401; a foreign `Origin` got 403; the tool list and a tool call carried the account's identity, and a second account's call carried its own. The client output is the same on all three adapters. Not shown: revoked and expired tokens, that one account cannot read another's jobs, and the challenge header (the probe's 401 carried none). The MCP server is not built in this delivery, so there was no live run from an editor.
