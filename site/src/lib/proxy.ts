/** Fetches a path of the /qubo proxy and turns failures into messages a visitor can act on. */
export async function proxied(path: string, block: number): Promise<Response> {
  const response = await fetch(path);
  if (response.status === 404) throw new Error(`Block ${block} was not found, or it has no QUBO.`);
  if (!response.ok) throw new Error(`The explorer answered ${response.status} for block ${block}. Try again in a moment.`);
  if (response.headers.get("content-type")?.includes("text/html")) throw new Error("The /qubo proxy is not set up on this host.");
  return response;
}
