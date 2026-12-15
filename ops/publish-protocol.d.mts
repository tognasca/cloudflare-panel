export function parsePublication(value: unknown): {
  name: string;
  image: string;
  hostname: string;
  port: number;
  containerPort: number;
  healthPath: string;
  postgres: boolean;
};
export function signPublication(job: unknown, key: string): { body: string; signature: string };
export function savePublicationJson(path: string, data: unknown): Promise<void>;
