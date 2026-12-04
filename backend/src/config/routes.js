// src/config/routes.js
const authRoutes = require("../routes/authRoutes");
const userRoutes = require("../routes/userRoutes");
const userGroupRoutes = require("../routes/userGroupRoutes");
const branchRoutes = require("../routes/branchRoutes");
const teamRoutes = require("../routes/teamRoutes");
const projectRoutes = require("../routes/projectRoutes");
const taskRoutes = require("../routes/taskRoutes");
const kanbanRoutes = require("../routes/kanbanRoutes");
const workspaceRoutes = require("../routes/workspaceRoutes");
const notificationRoutes = require("../routes/notificationRoutes");
const leadRoutes = require("../routes/leadRoutes");
const partnerRoutes = require("../routes/partnerRoutes");
const routingRoutes = require("../routes/routingRoutes");
const storeRoutes = require("../routes/storeRoutes");
const quotationRoutes = require("../routes/quotationRoutes");
const followupRoutes = require("../routes/followupRoutes");
const callRoutes = require("../routes/callRoutes");
const ticketRoutes = require("../routes/ticketRoutes");
const customerRoutes = require("../routes/customerRoutes");
const reportRoutes = require("../routes/reportRoutes");
const userBranchAccessRoutes = require("../routes/userBranchAccessRoutes");
const configRoutes = require("../routes/configRoutes");
const productRoutes = require("../routes/productRoutes");
const attachmentRoutes = require("../routes/attachmentRoutes");
const workSettingsRoutes = require("../routes/workSettingsRoutes");
const presenceRoutes = require("../routes/presenceRoutes");
const tatRoutes = require("../routes/tatRoutes");
const todayRoutes = require("../routes/todayRoutes");
const cardRoutes = require("../routes/cardRoutes");
const cardPhotoRoutes = require("../routes/cardPhotoRoutes");
const callingRoutes = require("../routes/callingRoutes");
const phoneMarkRoutes = require("../routes/phoneMarkRoutes");
const walkInRoutes = require("../routes/walkInRoutes");
const floorRoutes = require("../routes/floorRoutes");
const auditRoutes = require("../routes/auditRoutes");
const { success, dbErrors } = require("../utils/responseHelper");
const database = require("./database");
const { version } = require("../../package.json");

const startedAt = new Date().toISOString();

function setupRoutes(app) {
  // While SQL Server is unreachable every /api call answers 503 at once instead
  // of waiting out the connect timeout. Backed by the cached health probe.
  app.use("/api", async (req, res, next) =>
    (await database.health()).database === "up" ? next() : dbErrors.connectionFailed(res),
  );

  app.use("/api/auth", authRoutes);
  app.use("/api/users", userRoutes);
  app.use("/api/user-groups", userGroupRoutes);
  app.use("/api/branches", branchRoutes);
  app.use("/api/teams", teamRoutes);
  app.use("/api/projects", projectRoutes);
  app.use("/api/tasks", taskRoutes);
  app.use("/api/kanban", kanbanRoutes);
  app.use("/api/workspaces", workspaceRoutes);
  app.use("/api/notifications", notificationRoutes);
  app.use("/api/leads", leadRoutes);
  app.use("/api/partners", partnerRoutes);
  app.use("/api/quotations", quotationRoutes);
  app.use("/api/followups", followupRoutes);
  app.use("/api/calls", callRoutes);
  app.use("/api/tickets", ticketRoutes);
  app.use("/api/customers", customerRoutes);
  // /api/sources and /api/status were removed on 2026-08-04. They were the
  // pre-config-engine Status and LeadSource lists, superseded by tblLookup, and
  // no client had called them for months. Their SPs take no @CompId — not
  // "forget to check it", there is no parameter — so sp_DeleteStatus deleted
  // whatever row id it was handed, whoever owned it. Deleting the routes closes
  // that outright; the legacy tables and SPs are a separate DB cleanup.
  app.use("/api/reports", reportRoutes);
  app.use("/api/user-branch-access", userBranchAccessRoutes);
  app.use("/api/config", configRoutes);
  app.use("/api/products", productRoutes);
  app.use("/api/attachments", attachmentRoutes);
  app.use("/api/work", workSettingsRoutes);
  app.use("/api/presence", presenceRoutes);
  app.use("/api/tat", tatRoutes);
  app.use("/api/today", todayRoutes);
  app.use("/api/Card", cardRoutes); // VisiScan app paths (JRS contract)
  app.use("/uploads/cards", cardPhotoRoutes);
  app.use("/api/calling", callingRoutes); // 149 calling lists
  app.use("/api/phoneMark", phoneMarkRoutes); // 149 do-not-call / caution marks
  app.use("/api/walkins", walkInRoutes); // 164 walk-ins + door counts
  app.use("/api/floor", floorRoutes); // 171 "Need help" on the shop floor
  app.use("/api/audit", auditRoutes); // F6 audit log viewer (admin)
  app.use("/api/routing", routingRoutes); // 169 nearest showroom for a PIN
  app.use("/api/stores", storeRoutes); // 175 the Stores page

  // Polled by Docker's HEALTHCHECK and devlens. Public, so it names no DB server,
  // user or connection string, and a failure is reported by its code only.
  app.get("/health", async (req, res) => {
    const db = await database.health();
    const up = db.database === "up";
    return res.status(up ? 200 : 503).json({
      status: up ? "ok" : "degraded",
      ...db,
      service: process.env.SERVICE_NAME || "Nexus CRM API",
      version,
      environment: process.env.NODE_ENV || "development",
      startedAt,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * Connectivity probe. Unauthenticated on purpose — it is what nginx and a
   * human debugging a deploy reach for, and requiring a token would defeat that.
   *
   * It no longer echoes DB_SERVER and DB_NAME, though. Those named the database
   * host and catalogue to anyone who could curl the domain, which is a free head
   * start for anyone probing the box and buys the operator nothing they cannot
   * read from their own .env. Whether the connection works, and how long it
   * took, is the entire useful answer.
   */
  app.get("/test-db", async (req, res) => {
    try {
      const startTime = Date.now();
      const isConnected = await database.testConnection();
      if (!isConnected) return dbErrors.connectionFailed(res);
      return success(res, "Database connected", {
        connectionTimeMs: Date.now() - startTime,
      });
    } catch (err) {
      return dbErrors.connectionFailed(res);
    }
  });
}

module.exports = { setupRoutes };
