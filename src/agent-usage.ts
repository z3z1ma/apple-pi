export const mcpUsage = `  apple-pi mcp [servers [SERVER]]
  apple-pi mcp tools|prompts SERVER [NAME]
  apple-pi mcp resources SERVER [URI]
  apple-pi mcp templates SERVER [URI_TEMPLATE]
  apple-pi mcp call|get SERVER NAME ['JSON']
  apple-pi mcp read SERVER URI`;

export const agentUsage = `  apple-pi skills [NAME]
  apple-pi tools [NAME]
  apple-pi NAME ['JSON']
  apple-pi controls [NAME]
  apple-pi control NAME ['JSON']
  apple-pi operations [NAME] [--host HOST]
  apple-pi operation NAME [--host HOST] [--revision PIN] ['JSON']
${mcpUsage}`;
