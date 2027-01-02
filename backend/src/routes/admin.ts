import { adminPlannedMealsRouter } from "./plannedMealRoutes.js";
import { adminLocalServersRouter } from "./localServer.js";
import { adminWatchesRouter } from "../watches.js";
import { directCallLog, mountDirectCallRoutes } from "../directCall.js";
import type { CallConfig } from "../voiceCall.js";
import { adminCompaniesRouter } from "./companyRoutes.js";
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { bearer, checkPassword, issueToken, readToken, requireAdmin, tokenIssuedAt } from "../auth.js";
import type { EmailSender } from "../email.js";
import { adminPasswordRouter } from "./adminPassword.js";
import { OPEN, STATUSES } from "../orderFlow.js";
import { AWAITING } from "../locationRequest.js";
import { ISSUE_KINDS } from "../driver.js";
import { availability } from "../openingHours.js";
import { pushByRestaurant, REACH_SELECT, reachOf, unreachableReason } from "../restaurantReach.js";
import { BREAK_EVEN_PER_DAY, buildReport, salariesPerDay, startOfDayUtc, subscriptionsPerDay, zedekaRevenue, zedPlansPerDay } from "../stats.js";
import { adminCatalogRouter } from "./adminCatalog.js";
import { adminMenuEditRouter } from "../menuEdits.js";
import { adminPhotoLibraryRouter } from "../photoLibrary.js";
import { adminServicesRouter } from "./adminServices.js";
import { adminServiceRequestsRouter } from "./serviceApp.js";
import { adminZedRouter, type RoutingConfig } from "./zedApp.js";
import { adminManualRouter } from "./adminManual.js";
import { adminFinanceRouter } from "./adminFinance.js";
import { adminPaymentsRouter } from "./adminPayments.js";
import type { PaymentProvider } from "../payments/provider.js";
import { adminOrdersRouter } from "./adminOrders.js";
import { adminApiPartnersRouter } from "./partnerApi.js";
import { adminVendorsRouter } from "./adminVendors.js";
import type { Notifier } from "../notify.js";
import type { FileStore } from "../storage.js";
import { requireAccess, sameMailbox, type AdminAccess } from "../access.js";
import { pushRoutes } from "./partnerAccount.js";
import { levelInput, setUpdateLevel, versionHandler, versionReport } from "../appVersion.js";
import { configProblems } from "../config.js";
import { getSettings } from "../util.js";
import { MASTER, seesMoney, staffMay, type Staff } from "../team.js";
import { teamBoardAdminRoutes } from "../teamPresence.js";
import { teamChatAdminRoutes } from "../teamChat.js";
import { adminTeamRouter } from "./adminTeam.js";
import { adminHealthRouter } from "./adminHealth.js";
import { adminKpiRouter } from "./adminKpi.js";
import { adminTechRouter } from "./adminTech.js";
import type { OnlineCounter } from "../techSamples.js";
import type { AuditConfig } from "../securityAudit.js";
import { adminPromosRouter } from "./adminPromos.js";
import { adminRequestsRouter } from "./adminRequests.js";
import { adminNotificationsRouter } from "./adminNotifications.js";
import { adminAdsRouter } from "./ads.js";
import { adminReelsRouter } from "./reels.js";
import { adminMerchantsRouter } from "./adminMerchants.js";
import { adminFleetRouter } from "./adminFleet.js";
import { adminFavoritesRouter } from "./adminFavorites.js";
import { adminMdmRouter, type MdmConfig, notifyMemberLeft } from "./adminMdm.js";
import { adminCrmRouter } from "./adminCrm.js";
import { adminLeaseRouter } from "./adminLease.js";
import { adminLoyaltyRouter } from "./adminLoyalty.js";
import { adminRiderFinanceRouter } from "./adminRiderFinance.js";
import { adminLogisticsRouter } from "./adminLogistics.js";
import { adminSchoolRouter } from "./adminSchool.js";
import { adminChargingRouter } from "./adminCharging.js";
import { leasingPerDay } from "../lease.js";
import { adminScreensRouter } from "./screen.js";
import { adminHrRouter } from "./adminHr.js";
import { adminAccountingRouter } from "./adminAccounting.js";
import { adminBroadcastsRouter, type BroadcastConfig } from "./adminBroadcasts.js";
import { adminWalletsRouter } from "./adminWallets.js";

// masterLogin false : connexion par ADMIN_PASSWORD fermée et jetons déjà émis par ce mot de passe refusés (audit du
// 31 déc. 2026 : un mot de passe partagé sans adresse e-mail ne dit pas qui s'est connecté). Absent : ouvert, comme avant.
type AdminConfig = { calls?: CallConfig; adminPassword: string; masterLogin?: boolean; adminSecret: string; files: FileStore; notifier: Notifier; access: AdminAccess; frontendOrigin?: string; mdm?: MdmConfig; email?: EmailSender; devCodes?: boolean; online?: OnlineCounter; audit?: AuditConfig; routing?: RoutingConfig; payments?: PaymentProvider | null; broadcasts?: BroadcastConfig | null };


export function adminRouter(prisma: PrismaClient, config: AdminConfig) {
  const router = Router();
  // Cloudflare Access d'abord, avant même le mot de passe.
  // Les membres actifs de l'équipe passent aussi, en plus de la liste ADMIN_EMAILS.
  router.use(
    // Même boîte aux lettres : rachadeissaka@ (session Access) couvre aussi rachadeissaka+adjoint@, etc.
    requireAccess(config.access, undefined, async (email) =>
      (await prisma.teamMember.findMany({ where: { active: true }, select: { email: true } })).some((m) => sameMailbox(m.email, email)),
    ),
  );

  const problems = configProblems(config);

  // Avec une adresse e-mail : compte d'un membre de l'équipe. Sans : mot de passe ADMIN_PASSWORD du directeur.
  router.post("/login", async (req, res) => {
    if (problems.length) {
      console.error(`Connexion admin refusée, secrets à corriger :\n- ${problems.join("\n- ")}`);
      res.status(503).json({ error: "Connexion admin désactivée : secrets du serveur trop faibles (voir les journaux du Worker)" });
      return;
    }
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (email) {
      const member = await prisma.teamMember.findUnique({ where: { email } });
      if (!member || !member.active || !(await bcrypt.compare(password, member.passwordHash))) {
        res.status(401).json({ error: "Adresse ou mot de passe incorrect" });
        return;
      }
      // Derrière Cloudflare Access, le compte doit être celui de l'adresse vérifiée par Access,
      // ou une variante « +... » de la même boîte (comptes de test d'un même propriétaire).
      const accessEmail: string | undefined = res.locals.accessEmail;
      if (accessEmail && !sameMailbox(accessEmail, member.email)) {
        res.status(403).json({ error: `Connectez-vous avec le compte de ${accessEmail}` });
        return;
      }
      await prisma.teamMember.update({ where: { id: member.id }, data: { lastLoginAt: new Date() } });
      res.json({ token: issueToken(config.adminSecret, Date.now(), "admin", member.id), name: member.name, role: member.role });
      return;
    }
    if (config.masterLogin === false) {
      res.status(403).json({ error: "Connexion par mot de passe seul désactivée. Connectez-vous avec votre adresse e-mail." });
      return;
    }
    if (!checkPassword(password, config.adminPassword)) {
      res.status(401).json({ error: "Mot de passe incorrect" });
      return;
    }
    res.json({ token: issueToken(config.adminSecret), name: MASTER.name, role: MASTER.role });
  });

  // Mot de passe oublié d'un membre de l'équipe : code par e-mail (désactivé, comme la connexion, si la clé est trop faible).
  if (!problems.length) router.use(adminPasswordRouter({ prisma, secret: config.adminSecret, devCodes: config.devCodes ?? false, email: config.email }));

  // Clé trop faible : aucun jeton admin n'est accepté, même bien signé (une clé courte se devine hors ligne).
  router.use(requireAdmin(problems.length ? "" : config.adminSecret));

  // Qui est connecté : un compte désactivé perd l'accès tout de suite, et le dispatcheur s'arrête à ses écrans.
  router.use(async (req, res, next) => {
    const subject = readToken(bearer(req), config.adminSecret)?.s ?? "";
    let staff: Staff = MASTER;
    if (subject === "admin") {
      if (config.masterLogin === false) {
        res.status(401).json({ error: "Session fermée : reconnectez-vous avec votre adresse e-mail" });
        return;
      }
      // Jeton du directeur (mot de passe ADMIN_PASSWORD) : révocable (revue du 24 décembre 2026). Avant, un jeton
      // volé restait valable jusqu'à son expiration, sans moyen de le couper.
      // (Délégué absent seulement dans les fausses bases des tests : la vraie base a toujours la table, migration 0130.)
      const security = await (prisma as Partial<PrismaClient>).adminSecurity?.findUnique({ where: { id: 1 } });
      const issued = tokenIssuedAt(req, config.adminSecret) ?? 0;
      if (security?.adminSessionsValidFrom && issued < security.adminSessionsValidFrom.getTime()) {
        res.status(401).json({ error: "Session fermée : reconnectez-vous" });
        return;
      }
    } else {
      const member = await prisma.teamMember.findUnique({ where: { id: subject }, select: { id: true, name: true, role: true, active: true, sessionsValidFrom: true } });
      // Session ouverte avant un changement de mot de passe : fermée.
      const issued = tokenIssuedAt(req, config.adminSecret) ?? 0;
      if (!member?.active || (member.sessionsValidFrom && issued < member.sessionsValidFrom.getTime())) {
        res.status(401).json({ error: "Compte désactivé ou supprimé" });
        return;
      }
      staff = { id: member.id, name: member.name, role: member.role };
    }
    if (!staffMay(staff.role, req.method, req.path)) {
      res.status(403).json({ error: "Réservé au directeur" });
      return;
    }
    res.locals.staff = staff;
    next();
  });

  router.get("/me", (_req, res) => {
    res.json(res.locals.staff);
  });
  // Appli d'équipe : tableau « Qui fait quoi » et statuts (src/teamPresence.ts).
  teamBoardAdminRoutes(router, prisma, config.adminSecret);
  // Conversation de l'équipe (src/teamChat.ts).
  teamChatAdminRoutes(router, prisma, { files: config.files, notifier: config.notifier });
  // « Déconnecter le directeur partout » : tous les jetons du mot de passe directeur émis avant maintenant sont
  // refusés (appareil perdu, mot de passe ADMIN_PASSWORD changé). Le directeur connecté par ce mot de passe reçoit un
  // jeton neuf et garde la main sur cet appareil.
  router.post("/security/director-sessions/revoke", async (_req, res) => {
    const staff = res.locals.staff as Staff;
    if (staff.role !== "DIRECTOR") {
      res.status(403).json({ error: "Réservé au directeur" });
      return;
    }
    const now = new Date();
    await prisma.adminSecurity.upsert({ where: { id: 1 }, update: { adminSessionsValidFrom: now }, create: { id: 1, adminSessionsValidFrom: now } });
    res.json({ revokedAt: now, token: staff.id === null ? issueToken(config.adminSecret, now.getTime() + 1) : null });
  });
  // Écran du bureau : liens des moniteurs et objectif du jour.
  router.use(adminScreensRouter(prisma, { frontendOrigin: config.frontendOrigin, online: config.online }));
  // Chaque membre a ses propres abonnements (sujet = son id) : les pop-ups suivent son rôle et ses réglages.
  pushRoutes(router, prisma, config.notifier, "admin", (res) => (res.locals.staff as Staff).id ?? "admin", "/admin", config.adminSecret);
  // Versions des applis (écrans validés le 28 décembre 2026) : chaque membre dit la version de son appli admin ; la page
  // Versions des applis liste qui a encore une ancienne version et règle le message (directeur seul, voir team.ts).
  router.post("/app-version", versionHandler(prisma, "ADMIN", async (res) => {
    const staff = res.locals.staff as Staff;
    return { id: staff.id ?? "admin", name: staff.name, phone: null };
  }));
  router.get("/settings/app-versions", async (_req, res) => {
    res.json(await versionReport(prisma));
  });
  router.put("/settings/app-versions", async (req, res) => {
    const parsed = levelInput.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "Choix invalide" });
    res.json({ levels: await setUpdateLevel(prisma, parsed.data.app, parsed.data.level) });
  });
  // Appels directs dans l'appli (src/directCall.ts) : l'équipe appelle livreurs, restaurants, boutiques et marchands,
  // et répond à « Appeler Zedeka ». Le compte du directeur (sans id) répond sous « admin ».
  mountDirectCallRoutes(router, prisma, config.notifier, config.calls ?? {}, (res) => ({ party: { kind: "TEAM" }, user: (res.locals.staff as Staff).id ?? "admin" }));
  router.get("/calls/log", async (req, res) => {
    res.json(await directCallLog(prisma, config.notifier, 100, typeof req.query.avec === "string" ? req.query.avec : null));
  });
  // « Alertes critiques seulement » pour cet appareil (appli mobile de l'admin) : lu et réglé par l'adresse
  // d'abonnement du navigateur, limité aux abonnements du membre connecté.
  router.post("/push/critical", async (req, res) => {
    const parsed = z.object({ endpoint: z.string().min(1).max(1000), on: z.boolean().optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Abonnement inconnu" });
      return;
    }
    const where = { endpoint: parsed.data.endpoint, role: "admin", subject: (res.locals.staff as Staff).id ?? "admin" };
    if (parsed.data.on !== undefined) await prisma.pushSubscription.updateMany({ where, data: { alarmOnly: parsed.data.on } });
    const sub = await prisma.pushSubscription.findFirst({ where, select: { alarmOnly: true } });
    if (!sub) {
      res.status(404).json({ error: "Activez d'abord les notifications sur cet appareil" });
      return;
    }
    res.json({ on: sub.alarmOnly });
  });

  // Compteurs du menu latéral : ce qui attend une action (commandes, demandes, candidatures) et l'état du terrain
  // en direct (livreurs libres ou en course, restaurants ouverts ou fermés), visibles sans ouvrir les pages.
  router.get("/nav", async (_req, res) => {
    const role = (res.locals.staff as Staff).role;
    // Ressources humaines et comptabilité : leurs seuls compteurs, rien des opérations.
    const hrLeaves = () => Promise.resolve(prisma.employeeLeave?.count({ where: { status: "REQUESTED" } }) ?? 0).catch(() => 0);
    const payrollToPay = () => Promise.resolve(prisma.payslip?.count({ where: { status: "VALIDATED" } }) ?? 0).catch(() => 0);
    if (role === "HR") {
      res.json({ hrLeaves: await hrLeaves() });
      return;
    }
    if (role === "ACCOUNTANT") {
      const [cashOrders, leasePayments, toPay] = await Promise.all([
        prisma.order.count({ where: { status: "DELIVERED", paymentMethod: "CASH", cashCollectionId: null, driverId: { not: null } } }),
        Promise.resolve(prisma.leasePayment?.count({ where: { status: "PENDING" } }) ?? 0).catch(() => 0),
        payrollToPay(),
      ]);
      res.json({ cashOrders, leasePayments, payrollToPay: toPay });
      return;
    }
    const DRIVER_ON_DUTY = { active: true, status: "APPROVED", deletedAt: null } as const;
    const busyOrder = { some: { status: { in: OPEN } } };
    const now = new Date();
    // Suivi CRM : rappels de la personne connectée (ou de toute l'équipe) à faire aujourd'hui ou en retard.
    const me = (res.locals.staff as Staff).name;
    const endOfDay = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
    endOfDay.setUTCDate(endOfDay.getUTCDate() + 1); // Lomé est à l'heure UTC
    // Lu toutes les quelques secondes par chaque écran de l'admin : tous les compteurs sont lancés en parallèle
    // (chacun reste une requête à la base ; avant, six étapes se suivaient).
    const [
      newOrders,
      ordersInProgress,
      toDispatch,
      driverIssues,
      parcelsInProgress,
      parcelsAwaitingPosition,
      pendingDrivers,
      driversFree,
      driversBusy,
      restaurants,
      cashOrders,
      pendingVendors,
      openRequests,
      urgentRequests,
      crmDue,
      zedDrivers,
      zedPayments,
      leasePayments,
      pendingLeaves,
      toPay,
      schoolPending,
    ] = await Promise.all([
      prisma.order.count({ where: { status: "PENDING" } }),
      prisma.order.count({ where: { status: { in: OPEN.filter((s) => s !== "PENDING") } } }),
      prisma.order.count({
        where: {
          status: { in: OPEN },
          driverId: null,
          fulfillment: "DELIVERY",
          OR: [{ type: "PARCEL", storeSale: false }, { status: { in: ["READY", "PICKED_UP"] } }],
          // Comme la page Répartition : un colis qui attend la position du destinataire n'est pas encore à répartir.
          NOT: { locationRequest: { status: { in: AWAITING } } },
        },
      }),
      // Problèmes signalés par les livreurs (panne, client absent…) encore ouverts.
      prisma.driverIssue.count({ where: { resolvedAt: null } }),
      prisma.order.count({ where: { type: "PARCEL", status: { in: OPEN } } }),
      prisma.order.count({ where: { type: "PARCEL", status: { in: OPEN }, locationRequest: { status: { in: AWAITING } } } }),
      // Les conducteurs Zed inscrits seuls sont comptés à part (zedToReview).
      prisma.driver.count({ where: { status: "PENDING", deletedAt: null, deliveries: true } }),
      // En ligne et libres : ceux à qui une course peut partir tout de suite.
      prisma.driver.count({ where: { ...DRIVER_ON_DUTY, online: true, orders: { none: { status: { in: OPEN } } } } }),
      // Occupés : une course en cours (même si l'application est passée hors ligne entre-temps).
      prisma.driver.count({ where: { ...DRIVER_ON_DUTY, orders: busyOrder } }),
      prisma.restaurant.findMany({ where: { active: true }, select: { active: true, temporarilyClosed: true, closedUntil: true, openingHours: true } }),
      prisma.order.count({ where: { status: "DELIVERED", paymentMethod: "CASH", cashCollectionId: null, driverId: { not: null } } }),
      prisma.vendorApplication.count({ where: { status: "PENDING" } }),
      // Demandes encore dans la file commune (personne ne s'en occupe).
      prisma.supportRequest.count({ where: { status: "OPEN" } }),
      prisma.supportRequest.count({ where: { status: { not: "DONE" }, priority: "URGENT" } }),
      Promise.resolve(prisma.crmTask?.count({ where: { doneAt: null, dueAt: { lt: endOfDay }, OR: [{ assignedTo: me }, { assignedTo: null }] } }) ?? 0).catch(() => 0),
      // Mode Zed : dossiers à vérifier et paiements du plan à confirmer.
      prisma.driver.count({ where: { zedStatus: "PENDING", deletedAt: null } }),
      prisma.zedPayment.count({ where: { status: "PENDING" } }),
      // Leasing de motos : paiements mobile money à confirmer.
      Promise.resolve(prisma.leasePayment?.count({ where: { status: "PENDING" } }) ?? 0).catch(() => 0),
      // RH et comptabilité, pour le directeur et l'administrateur adjoint.
      ["DIRECTOR", "DEPUTY"].includes(role) ? hrLeaves() : 0,
      ["DIRECTOR", "DEPUTY"].includes(role) ? payrollToPay() : 0,
      // Transport scolaire : demandes d'abonnement à valider.
      Promise.resolve(prisma.schoolPass?.count({ where: { status: "PENDING" } }) ?? 0).catch(() => 0),
    ]);
    const restaurantsOpen = restaurants.filter((r) => availability(r, now).open).length;
    res.json({
      hrLeaves: pendingLeaves,
      payrollToPay: toPay,
      zedToReview: zedDrivers + zedPayments,
      leasePayments,
      schoolPending,
      newOrders,
      ordersInProgress,
      toDispatch,
      driverIssues,
      parcelsInProgress,
      parcelsAwaitingPosition,
      pendingDrivers,
      driversFree,
      driversBusy,
      restaurantsOpen,
      restaurantsClosed: restaurants.length - restaurantsOpen,
      cashOrders,
      pendingVendors,
      openRequests,
      urgentRequests,
      crmDue,
    });
  });

  // Livreurs salariés actuellement payés : validés et actifs.
  const STAFF_ON_PAYROLL = { employment: "STAFF", status: "APPROVED", active: true } as const;

  // Revenus fixes du jour : abonnements des commerces actifs (restaurants et boutiques), plans Zed en cours
  // (chacun ramené à la journée). Les mêmes sommes servent au tableau de bord et au rapport.
  async function recurringPerDay(now = new Date()) {
    const [restaurants, plans, leases, driverSubs] = await Promise.all([
      prisma.restaurant.findMany({ where: { active: true, subscriptionFee: { not: null } }, select: { subscriptionFee: true } }),
      prisma.zedPayment.findMany({ where: { status: "CONFIRMED", startsAt: { lte: now }, endsAt: { gt: now } }, select: { amount: true, days: true } }),
      // Leasing de motos : prix par jour des contrats en cours.
      Promise.resolve(prisma.leaseContract?.findMany({ where: { status: "ACTIVE" }, select: { dailyRate: true } }) ?? []).catch(() => []),
      // Abonnements des livreurs indépendants en cours (src/driverFee.ts), ramenés à la journée.
      Promise.resolve(prisma.driverSubscription?.findMany({ where: { startsAt: { lte: now }, endsAt: { gt: now } }, select: { amount: true, days: true, driverId: true } }) ?? []).catch(() => []),
    ]);
    const subscriptions = subscriptionsPerDay(restaurants);
    const zedPlans = zedPlansPerDay(plans);
    const leasing = leasingPerDay(leases);
    const driverPlans = zedPlansPerDay(driverSubs);
    return {
      subscriptions,
      zedPlans,
      leasing,
      driverPlans,
      leasedBikes: leases.length,
      total: subscriptions + zedPlans + leasing + driverPlans,
      subscribedRestaurants: restaurants.length,
      zedPlanDrivers: plans.length,
      subscribedDrivers: new Set(driverSubs.map((d) => d.driverId)).size,
    };
  }

  router.get("/dashboard", async (_req, res) => {
    const today = startOfDayUtc(new Date());
    const [todayOrders, byStatus, recent, pendingDrivers, recurring, staff, cancelledToday] = await Promise.all([
      prisma.order.findMany({
        where: { createdAt: { gte: today }, status: { not: "CANCELLED" } },
        select: { deliveryFee: true, extraFee: true, discount: true, promoPayer: true, commission: true, driverEarning: true, total: true, type: true, createdAt: true, deliveredAt: true, zone: { select: { name: true } } },
      }),
      prisma.order.groupBy({ by: ["status"], _count: { _all: true }, where: { createdAt: { gte: today } } }),
      prisma.order.findMany({
        orderBy: { createdAt: "desc" },
        take: 8,
        select: {
          id: true,
          code: true,
          type: true,
          status: true,
          total: true,
          createdAt: true,
          restaurant: { select: { name: true } },
          driver: { select: { name: true } },
        },
      }),
      prisma.driver.count({ where: { status: "PENDING" } }),
      recurringPerDay(),
      prisma.driver.findMany({ where: STAFF_ON_PAYROLL, select: { monthlySalary: true } }),
      prisma.order.aggregate({ _sum: { cancellationFee: true }, where: { createdAt: { gte: today }, status: "CANCELLED" } }),
    ]);
    const subscriptions = recurring.subscriptions;
    const salaries = salariesPerDay(staff);
    const cancellationFees = cancelledToday._sum.cancellationFee ?? 0;
    const revenue = todayOrders.reduce((sum, o) => sum + zedekaRevenue(o), 0) + cancellationFees + recurring.total;
    // Pour les graphiques du tableau de bord : commandes par heure (Lomé = UTC), par zone, délai moyen des livrées.
    const byHour = Array.from({ length: 24 }, (_, h) => todayOrders.filter((o) => o.createdAt.getUTCHours() === h).length);
    const zoneCounts = new Map<string, number>();
    for (const o of todayOrders) zoneCounts.set(o.zone.name, (zoneCounts.get(o.zone.name) ?? 0) + 1);
    const byZone = [...zoneCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    const delivered = todayOrders.filter((o) => o.deliveredAt);
    const avgDeliveryMinutes = delivered.length
      ? Math.round(delivered.reduce((sum, o) => sum + (o.deliveredAt!.getTime() - o.createdAt.getTime()), 0) / delivered.length / 60_000)
      : null;
    // Le dispatcheur voit l'activité du jour, pas les montants (revenu, salaires, abonnements).
    const money = seesMoney(res);
    res.json({
      money,
      today: {
        orders: todayOrders.length,
        parcels: todayOrders.filter((o) => o.type === "PARCEL").length,
        breakEven: BREAK_EVEN_PER_DAY,
        avgDeliveryMinutes,
        ...(money
          ? {
              revenue,
              orderValue: todayOrders.reduce((sum, o) => sum + o.total, 0),
              subscriptions,
              subscribedRestaurants: recurring.subscribedRestaurants,
              zedPlans: recurring.zedPlans,
              zedPlanDrivers: recurring.zedPlanDrivers,
              leasing: recurring.leasing,
              leasedBikes: recurring.leasedBikes,
              driverPlans: recurring.driverPlans,
              subscribedDrivers: recurring.subscribedDrivers,
              cancellationFees,
              salaries,
              staffDrivers: staff.length,
              afterSalaries: revenue - salaries,
            }
          : { revenue: 0, orderValue: 0 }),
      },
      byHour,
      byZone,
      byStatus: Object.fromEntries(STATUSES.map((s) => [s, byStatus.find((g) => g.status === s)?._count._all ?? 0])),
      recent,
      pendingDrivers,
      ...(await liveBoard(today)),
    });
  });

  // Planche 9 : « Maintenant » (terrain en direct), « À traiter » (ce qui demande une action) et délais qui comptent
  // pour le client, avec les courses Zed du jour.
  async function liveBoard(today: Date) {
    const now = Date.now();
    const onDuty = { active: true, status: "APPROVED", deletedAt: null } as const;
    const [enRoute, kitchen, ready, toAssign, freeDrivers, zedAvailable, zedRides, pickedToday, issues, unanswered, silent] = await Promise.all([
      prisma.order.count({ where: { status: "PICKED_UP" } }),
      prisma.order.findMany({ where: { status: { in: ["CONFIRMED", "PREPARING"] } }, select: { confirmedAt: true, preparingAt: true, prepMinutes: true } }),
      prisma.order.count({ where: { status: "READY", readyAt: { lt: new Date(now - 15 * 60_000) } } }),
      prisma.order.count({
        where: { status: { in: OPEN }, driverId: null, fulfillment: "DELIVERY", OR: [{ type: "PARCEL", storeSale: false }, { status: { in: ["READY", "PICKED_UP"] } }], NOT: { locationRequest: { status: { in: AWAITING } } } },
      }),
      prisma.driver.count({ where: { ...onDuty, online: true, orders: { none: { status: { in: OPEN } } } } }),
      prisma.driver.count({ where: { ...onDuty, zedStatus: "ACTIVE", zedAvailable: true } }),
      prisma.zedRide.findMany({ where: { createdAt: { gte: today } }, select: { createdAt: true, acceptedAt: true, status: true } }),
      prisma.order.findMany({ where: { pickedUpAt: { gte: today }, readyAt: { not: null } }, select: { readyAt: true, pickedUpAt: true } }),
      prisma.driverIssue.findMany({ where: { resolvedAt: null }, orderBy: { createdAt: "asc" }, take: 5, include: { driver: { select: { name: true } }, order: { select: { id: true } } } }),
      prisma.order.findMany({ where: { status: "PENDING", alertedAdminAt: { not: null } }, take: 5, select: { id: true, restaurant: { select: { name: true, phone: true } } } }),
      // Livreurs avec une course en cours dont la position n'est pas arrivée depuis 5 min.
      prisma.driver.count({ where: { ...onDuty, orders: { some: { status: "PICKED_UP" } }, OR: [{ lastLocationAt: null }, { lastLocationAt: { lt: new Date(now - 5 * 60_000) } }] } }),
    ]);
    // Commerces ouverts en ce moment, avec un accès, mais que personne ne regarde : écran sans signal depuis 10 min et
    // sans notifications (src/restaurantReach.ts). Une commande chez eux s'annulerait seule au bout de 20 min.
    const at = new Date(now);
    const [shops, pushes] = await Promise.all([
      prisma.restaurant.findMany({
        where: { active: true, deletedAt: null },
        select: { id: true, name: true, phone: true, active: true, temporarilyClosed: true, closedUntil: true, openingHours: true, ...REACH_SELECT },
      }),
      pushByRestaurant(prisma),
    ]);
    // Liste des commerces avec l'âge de leur dernier signal (écran validé le 25/12) : ouverts d'abord, les injoignables en tête.
    const restaurants = shops
      .map((r) => {
        const open = availability(r, at).open;
        const reach = reachOf(r, pushes.get(r.id) ?? null, at);
        return { id: r.id, name: r.name, open, reachable: reach.reachable, lastSeenAt: reach.lastSeenAt?.toISOString() ?? null };
      })
      .sort((x, y) => Number(y.open) - Number(x.open) || Number(x.reachable) - Number(y.reachable) || x.name.localeCompare(y.name));
    const [onlineDrivers, dutyDrivers] = await Promise.all([
      prisma.driver.count({ where: { ...onDuty, online: true } }),
      prisma.driver.count({ where: onDuty }),
    ]);
    const unreachable = shops
      .filter((r) => availability(r, at).open)
      .map((r) => ({ r, reach: reachOf(r, pushes.get(r.id) ?? null, at) }))
      .filter(({ reach }) => reach.hasAccess && !reach.reachable)
      .slice(0, 5);
    // Garde-fou : un livreur indépendant actif avec une part par course à 0 % ne toucherait rien pour ses livraisons.
    const [freelance, rates] = await Promise.all([
      prisma.driver.count({ where: { ...onDuty, employment: "FREELANCE", deliveries: true } }),
      getSettings(prisma),
    ]);
    const unpaidKinds = [rates.foodDriverCommission === 0 && "repas", rates.parcelDriverCommission === 0 && "colis"].filter(Boolean);
    const lateKitchen = kitchen.filter((o) => {
      const start = (o.preparingAt ?? o.confirmedAt)?.getTime();
      return start && o.prepMinutes && now - start > o.prepMinutes * 60_000;
    }).length;
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    const pickup = avg(pickedToday.map((o) => (o.pickedUpAt!.getTime() - o.readyAt!.getTime()) / 60_000).filter((m) => m >= 0 && m < 240));
    const answer = avg(zedRides.filter((r) => r.acceptedAt).map((r) => (r.acceptedAt!.getTime() - r.createdAt.getTime()) / 1000));
    const todo = [
      ...issues.map((i) => ({ tone: "red", text: `Problème : ${(ISSUE_KINDS[i.kind as keyof typeof ISSUE_KINDS] ?? "signalé").toLowerCase()} (${i.driver.name.split(" ")[0]})`, href: "/admin/dispatch", action: "Voir" })),
      ...unanswered.map((o) => ({ tone: "orange", text: `Restaurant sans réponse : ${o.restaurant?.name ?? "?"}`, href: o.restaurant?.phone ? `tel:${o.restaurant.phone.replace(/ /g, "")}` : `/admin/commandes/${o.id}`, action: "Appeler" })),
      ...unreachable.map(({ r, reach }) => ({
        tone: "red",
        text: unreachableReason(r.name, reach, at) ?? r.name,
        href: r.phone ? `tel:${r.phone.replace(/ /g, "")}` : `/admin/restaurants/${r.id}`,
        action: r.phone ? "Appeler" : "Voir",
      })),
      ...(silent ? [{ tone: "sun", text: `${silent} livreur(s) sans signal depuis 5 min`, href: "/admin/dispatch", action: "Voir" }] : []),
      ...(freelance && unpaidKinds.length
        ? [{ tone: "orange", text: `Part du livreur à 0 % (${unpaidKinds.join(" et ")}) : ${freelance} indépendant(s) ne toucheraient rien`, href: "/admin/reglages", action: "Régler" }]
        : []),
    ];
    return {
      live: { enRoute, kitchen: kitchen.length, toAssign, late: lateKitchen + ready, freeDrivers, zedAvailable, onlineDrivers, dutyDrivers },
      restaurants,
      zedToday: zedRides.filter((r) => r.status !== "CANCELLED" && r.status !== "NO_DRIVER").length,
      delays: { pickupMinutes: pickup == null ? null : Math.round(pickup), zedAnswerSeconds: answer == null ? null : Math.round(answer) },
      todo,
    };
  }

  router.get("/report", async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 92);
    const from = new Date(startOfDayUtc(new Date()).getTime() - (days - 1) * 86_400_000);
    const recurring = await recurringPerDay();
    const staff = await prisma.driver.findMany({ where: STAFF_ON_PAYROLL, select: { monthlySalary: true } });
    const orders = await prisma.order.findMany({
      where: { createdAt: { gte: from } },
      select: {
        type: true,
        status: true,
        deliveryFee: true,
        extraFee: true,
        discount: true,
        promoPayer: true,
        commission: true,
        driverEarning: true,
        createdAt: true,
        deliveredAt: true,
        storeSale: true,
        cancellationFee: true,
        restaurant: { select: { name: true } },
      },
    });
    res.json(
      buildReport(
        // Ventes des boutiques en ligne : leur commission compte à part des colis envoyés.
        orders.map((o) => ({ ...o, restaurantName: o.restaurant?.name ?? (o.storeSale ? "Boutiques" : o.type === "PARCEL" ? "Colis" : "—") })),
        from,
        days,
        recurring.total,
        salariesPerDay(staff),
      ),
    );
  });

  // Saisie manuelle (téléphone, WhatsApp…) : avant /orders/:id, qui prendrait « manual » pour un numéro de commande.
  router.use(adminManualRouter(prisma, { notifier: config.notifier, frontendOrigin: config.frontendOrigin, routing: config.routing, mobileMoneyReady: config.payments === undefined ? undefined : !!config.payments }));
  router.use(adminOrdersRouter(prisma, config.notifier));
  router.use(adminLocalServersRouter(prisma));
  // Montres des serveurs : numérotées et attribuées aux restaurants par Zedeka (src/watches.ts).
  router.use(adminWatchesRouter(prisma));
  router.use(adminApiPartnersRouter(prisma));
  router.use(adminTeamRouter(prisma, { onMemberLeft: (m) => notifyMemberLeft(config.mdm, m) }));
  router.use(adminHealthRouter(prisma));
  router.use(adminKpiRouter(prisma));
  router.use(adminTechRouter(prisma, { online: config.online, audit: config.audit, notifier: config.notifier }));
  router.use(adminPromosRouter(prisma));
  router.use(adminRequestsRouter(prisma));
  router.use(adminCrmRouter(prisma));
  router.use(adminNotificationsRouter(prisma));
  router.use(adminBroadcastsRouter(prisma, config.broadcasts ?? null));
  router.use(adminServicesRouter(prisma));
  router.use(adminServiceRequestsRouter(prisma, config.notifier));
  router.use(adminCatalogRouter(prisma, { frontendOrigin: config.frontendOrigin ?? "", files: config.files }));
  router.use(adminMenuEditRouter(prisma, { frontendOrigin: config.frontendOrigin }));
  router.use(adminPhotoLibraryRouter(prisma, { frontendOrigin: config.frontendOrigin, adminSecret: config.adminSecret }));
  router.use(adminAdsRouter(prisma, { files: config.files, frontendOrigin: config.frontendOrigin ?? "" }));
  router.use(adminReelsRouter(prisma, { files: config.files, frontendOrigin: config.frontendOrigin ?? "" }));
  router.use(adminFinanceRouter(prisma));
  router.use(adminPaymentsRouter(prisma, { notifier: config.notifier, provider: config.payments ?? null }));
  // Page « Portefeuilles » (PORTEFEUILLE.md §12).
  router.use(adminWalletsRouter(prisma, { notifier: config.notifier }));
  router.use(adminVendorsRouter(prisma, { files: config.files }));
  router.use(adminMerchantsRouter(prisma));
  router.use(adminFavoritesRouter(prisma));
  router.use(adminMdmRouter(prisma, config.mdm));
  router.use(adminFleetRouter(prisma, { files: config.files, notifier: config.notifier }));
  router.use(adminLeaseRouter(prisma, { notifier: config.notifier }));
  router.use(adminLoyaltyRouter(prisma, { notifier: config.notifier }));
  router.use(adminRiderFinanceRouter(prisma, { notifier: config.notifier }));
  router.use(adminLogisticsRouter(prisma, { notifier: config.notifier }));
  router.use(adminHrRouter(prisma, { files: config.files }));
  router.use(adminAccountingRouter(prisma));
  router.use(adminSchoolRouter(prisma, { notifier: config.notifier }));
  router.use(adminPlannedMealsRouter(prisma));
  router.use(adminCompaniesRouter(prisma));
  router.use(adminChargingRouter(prisma));
  router.use(adminZedRouter(prisma, { notifier: config.notifier, files: config.files }));

  return router;
}
