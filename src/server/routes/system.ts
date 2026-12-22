import type { FastifyInstance } from "fastify";
import type { BlenderInfo } from "../../shared/model.ts";
import type { BlenderStatus, SystemCheck } from "../../shared/types.ts";

/**
 * POST /api/system/recheck: looks for ffmpeg, the browser and Blender again (the setup card's Check again).
 * GET /api/system/blender: Blender as found now.
 */
export function systemRoutes(
  app: FastifyInstance,
  options: { recheck: () => Promise<SystemCheck>; blender: () => Promise<BlenderInfo | null> },
): void {
  app.post("/api/system/recheck", async () => options.recheck());
  app.get(
    "/api/system/blender",
    async (): Promise<BlenderStatus> => ({ blender: await options.blender() }),
  );
}
