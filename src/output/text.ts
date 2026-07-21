import type { PathQueryResult, RankedRoute } from "../core/ranked-routes.js";
import { PalbreedError } from "../domain/errors.js";
import type { Gender, PalRecord, PalSnapshot } from "../domain/model.js";

export function renderPathText(
  result: PathQueryResult,
  snapshot: PalSnapshot,
  warnings: readonly string[] = [],
): string {
  const palById = new Map(snapshot.pals.map((pal) => [pal.id, pal]));
  const lines = [
    `${result.from.names.zhCN} -> ${result.to.names.zhCN}`,
    `最短：${result.generations} 代 | 共 ${result.totalRoutes.toString(10)} 条路线 | 当前展示 ${result.returnedRoutes} 条`,
  ];

  for (const [routeIndex, route] of result.routes.entries()) {
    lines.push("");
    if (result.routes.length > 1) {
      lines.push(`路线 ${routeIndex + 1}`);
    }
    lines.push(...renderRoute(route, palById));
  }

  const hasAlternativePartners = result.routes.some((route) =>
    route.steps.some((step) => step.partnerOptions.length > 1),
  );
  if (hasAlternativePartners || result.truncated) {
    lines.push("");
    lines.push("每一步还有其他可选配种方；使用 --limit 10 查看其他路线。");
  }
  for (const warning of warnings) {
    lines.push(`警告：${warning}`);
  }
  lines.push(`数据：Palworld ${snapshot.gameVersion} / ${snapshot.dataVersion}`);
  return lines.join("\n");
}

function renderRoute(route: RankedRoute, palById: ReadonlyMap<string, PalRecord>): string[] {
  return route.steps.map((step, index) => {
    const carrier = requirePal(step.carrierId, palById);
    const partner = requirePal(step.recommendedPartner.partnerId, palById);
    const child = requirePal(step.childId, palById);
    return `${index + 1}. ${carrier.names.zhCN}${genderLabel(step.recommendedPartner.carrierGender)} + ${partner.names.zhCN}${genderLabel(step.recommendedPartner.partnerGender)} -> ${child.names.zhCN}`;
  });
}

function genderLabel(gender: Gender | undefined): string {
  if (gender === "male") {
    return "（需雄性）";
  }
  if (gender === "female") {
    return "（需雌性）";
  }
  return "";
}

function requirePal(id: string, palById: ReadonlyMap<string, PalRecord>): PalRecord {
  const pal = palById.get(id);
  if (pal === undefined) {
    throw new PalbreedError("INTERNAL_ERROR", `Unknown Pal ID in route output: ${id}`, { id });
  }
  return pal;
}
