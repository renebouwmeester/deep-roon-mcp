// The name Roon lists under Settings › Extensions. DEEP_ROON_NAME tells two copies apart (a laptop's and a server's, or a build
// under test); empty or unset is the usual name. Only the name: the extension_id stays the same, since that is what Roon pairs with.
export const extensionName = (raw = process.env.DEEP_ROON_NAME): string => raw?.trim() || 'Deep Roon MCP';
