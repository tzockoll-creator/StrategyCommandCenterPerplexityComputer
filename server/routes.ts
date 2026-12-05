import type { Express, Request, Response, NextFunction } from "express";
import { type Server } from "http";
import crypto from "crypto";
import { z } from "zod";
import { storage } from "./storage";

const agentSeedItemSchema = z.object({
  agentId: z.string().trim().min(1).max(128),
  agentName: z.string().trim().min(1).max(200),
  summary: z.string().min(1).max(50_000),
  chartDataJson: z.string().max(200_000).nullable().optional(),
  fetchedAt: z.string().datetime({ offset: true }).optional(),
});

const seedPayloadSchema = z.object({
  agents: z.array(agentSeedItemSchema).min(1).max(50),
});

function requireSeedAuth(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.SEED_API_KEY?.trim();
  if (!expected) {
    return res.status(503).json({
      error: "Seed endpoint is disabled. Set SEED_API_KEY on the server to enable.",
    });
  }

  const headerKey = req.header("x-seed-api-key") || "";
  const authHeader = req.header("authorization") || "";
  const provided =
    headerKey ||
    (authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "");

  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return next();
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // Get latest snapshots for all agents
  app.get("/api/snapshots", async (_req, res) => {
    try {
      const snapshots = storage.getLatestSnapshots();
      res.json(snapshots);
    } catch (_error) {
      res.status(500).json({ error: "Failed to fetch snapshots" });
    }
  });

  // Get history for a specific agent
  app.get("/api/snapshots/:agentId", async (req, res) => {
    try {
      const agentId = req.params.agentId?.trim();
      if (!agentId || agentId.length > 128) {
        return res.status(400).json({ error: "Invalid agentId" });
      }
      const snapshots = storage.getSnapshotsByAgent(agentId);
      res.json(snapshots);
    } catch (_error) {
      res.status(500).json({ error: "Failed to fetch agent history" });
    }
  });

  // Protected seed / refresh data endpoint
  app.post("/api/seed", requireSeedAuth, async (req, res) => {
    try {
      const parsed = seedPayloadSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid seed payload" });
      }
      const results = [];
      for (const agent of parsed.data.agents) {
        const snap = storage.insertSnapshot({
          agentId: agent.agentId,
          agentName: agent.agentName,
          summary: agent.summary,
          chartDataJson: agent.chartDataJson ?? null,
          fetchedAt: agent.fetchedAt || new Date().toISOString(),
        });
        results.push(snap);
      }
      res.json({ inserted: results.length });
    } catch (_error) {
      res.status(500).json({ error: "Failed to seed data" });
    }
  });

  return httpServer;
}
