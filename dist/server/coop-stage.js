import { readPackedGameJson } from './packed-game-data.js';

const sourcePath = '/data/hero-events-v1.json';
const mapId = 262;
const dailyResetOffset = 8 * 60 * 60 * 1000;
const minRosterSize = 2;
const remoteBattleType = 2; // APK module 0061, REMOTE.

// Điều kiện, phí hiển thị và thưởng từ các nhiệm vụ trong APK.
const missions = new Map([
  [2594, { id: 2594, npcId: 3, minLevel: 35, setting: 706, escortCost: [0, 5, 30000], exp: 20000, silver: 0,
    coins: 10000, cityProsperity: 50, rewardItems: [[716, 6], [733, 1], [732, 1]], selectItems: [[1336, 1], [1335, 1]] }],
  [2597, { id: 2597, npcId: 3, minLevel: 50, setting: 194, escortCost: [0, 5, 50000], exp: 20000, silver: 0,
    coins: 0, cityProsperity: 0, rewardItems: [[40001, 1], [920, 1]], selectItems: [] }],
  [2606, { id: 2606, npcId: 3, minLevel: 50, setting: 194, escortCost: [0, 5, 50000], exp: 20000, silver: 10,
    coins: 0, cityProsperity: 0, rewardItems: [[40001, 1], [920, 1]], selectItems: [] }],
]);

export class CoopStageError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function requireStage(condition, code, text, status) {
  if (!condition) throw new CoopStageError(code, text, status);
}

export function isCoopStage(stageId) {
  return missions.has(stageId);
}

export async function loadCoopStage(stageId, env) {
  const mission = missions.get(stageId);
  requireStage(mission, 'coop_stage_unknown', 'Thử thách tổ đội không hợp lệ.', 404);
  const data = await readPackedGameJson(env, sourcePath);
  const profile = data.profiles?.[stageId];
  if (!profile?.groups.length) throw new Error('Thiếu cấu hình đội hình Thử Thách Anh Hùng.');
  const route = profile.layout === 'route';
  const nodes = route ? data.nodes : Array.from({ length: 16 }, (_, id) => ({ id,
    links: [id - 4, id + 4, id - 1, id + 1].filter(next => next >= 0 && next < 16 &&
      Math.abs(Math.floor(next / 4) - Math.floor(id / 4)) + Math.abs(next % 4 - id % 4) === 1) }));
  return { ...mission, mapId, profile, nodes, goal: route ? 100 : 15, revision: data.revision,
    actionMs: data.actionMs, waitMs: data.waitMs, data };
}

export function coopDay(now = Date.now()) {
  return new Date(Number(now) + dailyResetOffset).toISOString().slice(0, 10);
}

export function assertCoopRoster(stage, roles, currentMapId) {
  requireStage(currentMapId === stage.mapId && roles.every(role => role?.mapId === stage.mapId),
    'coop_wrong_map', 'Cả đội phải ở bản đồ Thử Thách Anh Hùng.');
  const army=roles.flatMap(role=>[role,...(role.battleLegionRoles??[])]);
  requireStage(army.length >= minRosterSize && army.length <= stage.profile.heroSlots.length,
    'coop_party_size', 'Đội hình này không phù hợp với thử thách.');
  requireStage(army.every(role => role.level >= stage.minLevel), 'coop_level', `Mọi thành viên phải đạt cấp ${stage.minLevel}.`);
  requireStage(roles.every(role => role.quests?.active?.[stage.id]?.official),
    'coop_mission_required', 'Mọi thành viên phải nhận cùng thử thách từ NPC đăng ký.');
}

export async function createCoopProgress(stageId, env, now = Date.now()) {
  const stage = await loadCoopStage(stageId, env);
  const groups = {};
  const choice = crypto.getRandomValues(new Uint16Array(stage.nodes.length));
  stage.nodes.forEach((node, index) => { groups[node.id] = stage.profile.groups[choice[index] % stage.profile.groups.length]; });
  if (stage.profile.layout === 'route') {
    groups[stage.data.mageNode] = stage.data.mageGroup;
    groups[stage.data.dragonNode] = stage.data.dragonGroup;
  }
  return { stageId, revision: stage.revision, day: coopDay(now), layout: stage.profile.layout,
    groups, position: 0, cleared: { 0: true }, round: 0, finished: false, phase: 'action', deadline: now + stage.actionMs };
}

function stepAllowed(stage, progress, nodeId, now) {
  requireStage(progress?.stageId === stage.id && progress.revision === stage.revision && progress.day === coopDay(now),
    'coop_stage_stale', 'Bàn thử thách đã hết hiệu lực.');
  requireStage(!progress.finished, 'coop_stage_finished', 'Tổ đội đã vượt thử thách.');
  requireStage(progress.phase !== 'wait' || now >= progress.deadline, 'coop_wait', 'Chờ hoàn tất di chuyển tới ô hiện tại.');
  const from = stage.nodes.find(node => node.id === progress.position);
  requireStage(from?.links.includes(nodeId), 'coop_node_unreachable', 'Chỉ được đi tới ô liền kề có đường nối.');
}

export async function startStage({ stageId, groupId, nodeId, roles, mapId: currentMapId, progress, env, now = Date.now() }) {
  const stage = await loadCoopStage(stageId, env);
  assertCoopRoster(stage, roles, currentMapId);
  requireStage(roles.every(role => role.hp > 0), 'coop_health', 'Thành viên chưa hồi phục sinh lực.');
  stepAllowed(stage, progress, nodeId, now);
  requireStage(nodeId !== stage.goal && !progress.cleared[nodeId] && progress.groups[nodeId] === groupId,
    'coop_group_mismatch', 'Trận ở ô này không khớp với bàn thử thách.');
  const allowed = new Set(stage.profile.groups);
  if (nodeId === stage.data.mageNode && stage.profile.layout === 'route') allowed.add(stage.data.mageGroup);
  if (nodeId === stage.data.dragonNode && stage.profile.layout === 'route') allowed.add(stage.data.dragonGroup);
  requireStage(allowed.has(groupId), 'coop_group_unknown', 'Đội hình địch không thuộc ải này.');
  const group = stage.data.groups.find(record => record.groupId === groupId);
  const enemyIds = new Set(group?.monsters.filter(id => id > 0));
  const monsters = stage.data.monsters.filter(record => enemyIds.has(record.id));
  if (!group || !enemyIds.size || monsters.length !== enemyIds.size) throw new Error('Dữ liệu đội hình địch thiếu định nghĩa.');
  return { stageId, groupId, nodeId, mapId: stage.mapId, battleType: remoteBattleType, group, monsters,
    ai: stage.data.ai.filter(record => enemyIds.has(record.id)), skills: stage.data.skills,
    heroSlots: stage.profile.heroSlots, petSlots: stage.profile.petSlots };
}

function move(stage, progress, nodeId, now) {
  return { ...progress, position: nodeId, cleared: { ...progress.cleared, [nodeId]: true },
    round: progress.round + 1, finished: nodeId === stage.goal, phase: 'wait', deadline: now + stage.waitMs };
}

export async function advanceCoopProgress(stageId, nodeId, progress, env, now = Date.now()) {
  const stage = await loadCoopStage(stageId, env);
  // Trận đã được cho phép khi bắt đầu. Ngày mới không hủy kết quả đang kết toán.
  requireStage(progress?.stageId === stageId && !progress.finished && !progress.cleared[nodeId] && nodeId !== stage.goal &&
    stage.nodes.find(node => node.id === progress.position)?.links.includes(nodeId),
    'coop_stage_changed', 'Tiến độ tổ đội đã thay đổi.');
  return move(stage, progress, nodeId, now);
}

export async function coopExit(stageId, nodeId, progress, env, now = Date.now()) {
  const stage = await loadCoopStage(stageId, env);
  stepAllowed(stage, progress, nodeId, now);
  requireStage(nodeId === stage.goal || !!progress.cleared[nodeId], 'coop_battle_required', 'Hãy đánh bại đội ở ô này trước.');
  return move(stage, progress, nodeId, now);
}
