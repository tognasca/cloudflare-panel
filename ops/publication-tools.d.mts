export function parsePublicationTool(value: unknown):
  | { type: "ports"; port: number | null }
  | { type: "digest"; image: string };
