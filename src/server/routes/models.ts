import { readFile } from "node:fs/promises";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  BuildModelsSchema,
  type FilmModels,
  MODEL_NAME_PATTERN,
  type ModelBuildReport,
} from "../../shared/model.ts";
import { BlenderMissing } from "../blender.ts";
import { type Film, readFilm } from "../films.ts";
import { type Models, modelFiles } from "../models.ts";
import type { Studio } from "../studio.ts";
import { sendError } from "./errors.ts";

interface IdParams {
  id: string;
}
interface ModelParams extends IdParams {
  name: string;
}

/** A film's 3D models: where each stands, building them with Blender, and their picture sheets. */
export function modelRoutes(app: FastifyInstance, studio: Studio, models: Models): void {
  async function filmOr(reply: FastifyReply, id: string): Promise<Film | null> {
    const films = studio.filmsDir;
    if (!films) {
      sendError(reply, 409, "no-workspace", "Choose a workspace folder first.");
      return null;
    }
    const film = await readFilm(films, id);
    if (!film) sendError(reply, 404, "not-found", "This film doesn't exist (any more).");
    return film;
  }

  app.get<{ Params: IdParams }>(
    "/api/films/:id/models",
    async (request, reply): Promise<FilmModels | FastifyReply> => {
      const film = await filmOr(reply, request.params.id);
      if (!film) return reply;
      const [info, list] = await Promise.all([
        models.blenderInfo(),
        models.list({ id: film.id, dir: film.path }),
      ]);
      return { blender: Boolean(info?.ok), models: list };
    },
  );

  app.post<{ Params: IdParams }>(
    "/api/films/:id/models/build",
    async (request, reply): Promise<ModelBuildReport | FastifyReply> => {
      const film = await filmOr(reply, request.params.id);
      if (!film) return reply;
      const body = BuildModelsSchema.safeParse(request.body ?? {});
      if (!body.success) {
        return sendError(
          reply,
          400,
          "bad-request",
          body.error.issues[0]?.message ?? "Bad request.",
        );
      }
      try {
        return await models.build({ id: film.id, dir: film.path }, body.data);
      } catch (error) {
        if (error instanceof BlenderMissing)
          return sendError(reply, 409, "no-blender", error.message);
        return sendError(reply, 500, "build-failed", (error as Error).message);
      }
    },
  );

  app.get<{ Params: ModelParams }>("/api/films/:id/models/:name/sheet", async (request, reply) => {
    const film = await filmOr(reply, request.params.id);
    if (!film) return reply;
    if (!MODEL_NAME_PATTERN.test(request.params.name)) {
      return sendError(reply, 404, "not-found", "No such model.");
    }
    const png = await readFile(modelFiles(film.path, request.params.name).sheet).catch(() => null);
    if (!png) return sendError(reply, 404, "not-found", "This model has no picture yet.");
    return reply.type("image/png").header("cache-control", "no-store").send(png);
  });
}
