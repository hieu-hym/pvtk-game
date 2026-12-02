import { partyWriteGuard } from './party-movement.js';
import { activeReward, retiredItem } from './retired-items.js';
import { coopDay, isCoopStage, loadCoopStage } from './coop-stage.js';

const claimId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const columns = 'id, role_id, stage_id, day, party_id, reward_json, granted_at, claimed_at, choice, save_revision';
const jsonError = (status, code, fields = {}) => ({ status, body: { code, ...fields } });
const conflict = revision => jsonError(409, 'revision_conflict', { revision });
const saved = (revision, updatedAt) => ({ status: 200, body: { revision, updatedAt } });

function rewardJson(stage) {
  return JSON.stringify({ coins: stage.coins, silver: stage.silver, exp: stage.exp, items: stage.rewardItems, choices: stage.selectItems });
}

// Đặt ngay sau lệnh cập nhật ô đích, trong cùng giao dịch D1.
export function coopRewardStatement(db, { stage, progress, partyId, members, now }) {
  if (!progress.finished || progress.stageId !== stage.id || !members.length) {
    throw Error('Tiến độ vượt ải chưa đủ điều kiện nhận thưởng.');
  }
  return db.prepare(`WITH winners(id, user_id, role_id) AS (VALUES ${members.map(() => '(?, ?, ?)').join(', ')})
    INSERT OR IGNORE INTO game_coop_rewards (id, user_id, role_id, stage_id, day, party_id, reward_json, granted_at, choice)
    SELECT id, user_id, role_id, ?, ?, ?, ?, ?, ? FROM winners WHERE changes() = 1`)
    .bind(...members.flatMap(member => [crypto.randomUUID(), member.user_id, member.role_id]),
      stage.id, progress.day, partyId, rewardJson(stage), now, stage.selectItems.length ? null : 0);
}

// Cùng giao dịch ghi kết quả trận, một thư riêng cho từng nhân vật.
function rewardStatements(db, rewards, { partyId, now }, condition, bindings) {
  return rewards.map(({ userId, roleId, stageId, claimKey, reward, name }) => db.prepare(`
    INSERT OR IGNORE INTO game_coop_rewards
    (id, user_id, role_id, stage_id, day, party_id, reward_json, granted_at, choice, grant_key)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${condition}`)
    .bind(crypto.randomUUID(), userId, roleId, stageId, coopDay(now), partyId,
      JSON.stringify({ ...reward, name }), now, reward.choices.length ? null : 0, claimKey, ...bindings));
}

export function dungeonRewardStatements(db, rewards, { matchId, settlement, partyId, now }) {
  return rewardStatements(db, rewards, { partyId, now },
    `EXISTS (SELECT 1 FROM game_battle_matches WHERE id = ? AND json_extract(state_json, '$.settlementId') = ?)`,
    [matchId, settlement]);
}

export function partyQuestRewardStatements(db, rewards, { action, leadId, revision, partyId, now }) {
  return rewardStatements(db, rewards, { partyId, now },
    `EXISTS (SELECT 1 FROM game_inventory_receipts WHERE user_id = ? AND revision = ?
        AND json_extract(items_json, '$.action') = ?)`, [leadId, revision, action]);
}

function receiptForRole(db, player, stageId, day) {
  return db.prepare(`SELECT ${columns} FROM game_coop_rewards
    WHERE user_id = ? AND role_id = ? AND stage_id = ? AND day = ? AND grant_key IS NULL`)
    .bind(player.user_id, player.role_id, stageId, day).first();
}

async function restoreLegacyClaim(db, player, stageId, day, now, env) {
  // Bản trước lưu bàn đã qua nhưng chưa có hàng chờ. Chỉ lấy lượt hoàn thành còn chưa trả nhiệm vụ.
  const eligibility = `FROM game_coop_runs run
    JOIN json_each(run.progress_json, '$.roster') participant ON participant.value = ?
    JOIN game_saves saved ON saved.user_id = ?
    JOIN json_each(saved.save_json, '$.characters') role ON json_extract(role.value, '$.id') = ?
    WHERE run.stage_id = ? AND json_extract(run.progress_json, '$.finished') = 1
      AND json_extract(run.progress_json, '$.day') = ?
      AND json_extract(role.value, ?) = 1
      AND (COALESCE(json_extract(role.value, '$.dailyActivity.day'), '') <> ? OR
        COALESCE(json_extract(role.value, ?), 0) = 0) LIMIT 1`;
  const bindings = [player.id, player.user_id, player.role_id, stageId, day,
    `$.quests.active."${stageId}".official`, day, `$.dailyActivity.completed."${stageId}"`];
  if (!await db.prepare(`SELECT 1 AS eligible ${eligibility}`).bind(...bindings).first()) return null;
  const stage = await loadCoopStage(stageId, env);
  await db.prepare(`INSERT OR IGNORE INTO game_coop_rewards
    (id, user_id, role_id, stage_id, day, party_id, reward_json, granted_at, choice)
    SELECT ?, ?, ?, run.stage_id, ?, run.party_id, ?, ?, ? ${eligibility}`)
    .bind(crypto.randomUUID(), player.user_id, player.role_id, day, rewardJson(stage), now,
      stage.selectItems.length ? null : 0, ...bindings).run();
  return receiptForRole(db, player, stageId, day);
}

function stageClaim(row) {
  const { reward, choice } = activeReward(row);
  return { claimId: row.id, stageId: row.stage_id, partyId: row.party_id, day: row.day,
    choice, choices: reward.choices.map(([itemId]) => itemId) };
}

export async function readCoopClaim(db, player, stageId, now, env) {
  if (!isCoopStage(stageId)) return null;
  const day = coopDay(now);
  let row = await receiptForRole(db, player, stageId, day);
  if (!row && env) row = await restoreLegacyClaim(db, player, stageId, day, now, env);
  // Thẻ hoàn thành vẫn dùng được để đóng bàn khi thành viên đã nhận thư từ tab khác.
  return row ? stageClaim(row) : null;
}

export async function selectCoopReward(db, player, { claimId: id, choice }, now) {
  if (!claimId.test(id ?? '') || !Number.isInteger(choice) || choice <= 0) return jsonError(400, 'coop_claim_invalid');
  const lookup = () => db.prepare(`SELECT ${columns} FROM game_coop_rewards WHERE id = ? AND user_id = ? AND role_id = ?`)
    .bind(id, player.user_id, player.role_id).first();
  let row = await lookup();
  if (!row) return jsonError(403, 'coop_claim_unavailable');
  const current = activeReward(row), options = current.reward.choices;
  if (!options.some(([item]) => item === choice)) return jsonError(409, 'coop_claim_choice');
  if (current.choice === null) {
    await db.prepare(`UPDATE game_coop_rewards SET choice = ?
      WHERE id = ? AND user_id = ? AND role_id = ? AND choice IS ? AND claimed_at IS NULL`)
      .bind(choice, id, player.user_id, player.role_id, row.choice).run();
    row = await lookup();
  }
  if (!row || row.choice !== choice) return jsonError(409, 'coop_claim_choice');
  return { status: 200, body: { claim: stageClaim(row), serverTime: now } };
}

export async function listCoopMail(db, player) {
  const { results } = await db.prepare(`SELECT ${columns} FROM game_coop_rewards
    WHERE user_id = ? AND role_id = ? AND claimed_at IS NULL ORDER BY granted_at DESC, id LIMIT 100`)
    .bind(player.user_id, player.role_id).all();
  return results.map(row => {
    const { reward, choice } = activeReward(row);
    return { claimId: row.id, stageId: row.stage_id, partyId: row.party_id, day: row.day, grantedAt: row.granted_at,
      choice, choices: reward.choices, items: [...reward.items, ...reward.choices.filter(([id]) => id === choice)],
      coins: reward.coins, silver: reward.silver, exp: reward.exp };
  });
}

function roleEntry(save, id) {
  return save.characters.find(character => character.id === id);
}

function itemCounts(role) {
  const counts = new Map();
  function add(id, quantity) {
    if (Number.isInteger(id) && !retiredItem(id) && Number.isInteger(quantity) && quantity > 0) {
      counts.set(id, (counts.get(id) ?? 0) + quantity);
    }
  }
  for (const item of role.inventory) if (item.slot >= 30 && !item.pet) add(item.itemId, item.quantity ?? 1);
  for (const item of role.pendingLoot ?? []) add(item.id, item.quantity);
  return counts;
}

function matchesNativeReward(previous, next, reward, choice) {
  if (JSON.stringify(previous.quests) !== JSON.stringify(next.quests) || previous.heroGridMission !== next.heroGridMission) return false;
  for (const currency of ['gold', 'coins', 'silver']) {
    if ((next[currency] ?? 0) !== (previous[currency] ?? 0) + (reward[currency] ?? 0)) return false;
  }
  const expected = itemCounts(previous);
  for (const [item, count] of [...reward.items, ...reward.choices.filter(([id]) => id === choice)]) {
    expected.set(item, (expected.get(item) ?? 0) + count);
  }
  const actual = itemCounts(next);
  return actual.size === expected.size && [...expected].every(([item, count]) => actual.get(item) === count);
}

function onlyRewardRoleChanged(previous, next, roleId) {
  const untouched = save => JSON.stringify({ ...save, characters: save.characters.filter(character => character.id !== roleId) });
  return untouched(previous) === untouched(next);
}

function hasDirectReward(previous, next, reward) {
  if ((reward.coins > 0 && next.coins > previous.coins) || (reward.silver > 0 && next.silver > previous.silver) ||
      next.level > previous.level || next.exp > previous.exp || next.exp2 > previous.exp2) return true;
  const beforeItems = itemCounts(previous);
  const afterItems = itemCounts(next);
  return [...reward.items, ...reward.choices].some(([id]) => (afterItems.get(id) ?? 0) > (beforeItems.get(id) ?? 0));
}

// Trình duyệt còn mở bản trước chỉ được lưu tiến độ, không phát thưởng trực tiếp ngoài thư.
export async function ordinaryCoopRewardConflict(db, userId, baseRevision, saveJson, now) {
  if (baseRevision <= 0) return false;
  const after = JSON.parse(saveJson);
  const day = coopDay(now);
  const completed = role => role?.dailyActivity?.day === day ? role.dailyActivity.completed : null;
  if (!after.characters.some(role => [2594, 2597, 2606].some(stageId => completed(role)?.[stageId] > 0))) return false;
  const { results } = await db.prepare(`SELECT role_id, stage_id, reward_json FROM game_coop_rewards
    WHERE user_id = ? AND day = ? AND claimed_at IS NULL`)
    .bind(userId, day).all();
  if (!results.length) return false;
  const old = await db.prepare('SELECT save_json FROM game_saves WHERE user_id = ? AND revision = ?')
    .bind(userId, baseRevision).first();
  if (!old) return false;
  const before = JSON.parse(old.save_json);
  return results.some(row => {
    const previous = roleEntry(before, row.role_id);
    const next = roleEntry(after, row.role_id);
    return previous && next && completed(next)?.[row.stage_id] > 0 && !(completed(previous)?.[row.stage_id] > 0) &&
      hasDirectReward(previous, next, activeReward(row).reward);
  });
}

async function accountSnapshot(db, userId) {
  return db.prepare('SELECT revision, save_json, updated_at FROM game_saves WHERE user_id = ?').bind(userId).first();
}

function sameAcknowledgement(receipt, account, baseRevision, saveJson) {
  return receipt.claimed_at !== null && receipt.save_revision === baseRevision + 1 &&
    account?.revision === receipt.save_revision && account.save_json === saveJson;
}

export async function settleCoopClaim(db, userId, baseRevision, saveJson, claim, now, guard) {
  if (!claim || !claimId.test(claim.claimId ?? '') || !Number.isInteger(claim.choice) || claim.choice < 0) {
    return jsonError(400, 'coop_claim_invalid');
  }
  const lookup = () => db.prepare(`SELECT ${columns} FROM game_coop_rewards WHERE id = ? AND user_id = ?`)
    .bind(claim.claimId, userId).first();
  const receipt = await lookup();
  if (!receipt) return jsonError(403, 'coop_claim_unavailable');
  const { reward, choice } = activeReward(receipt);
  if (choice === null || choice !== claim.choice) return jsonError(409, 'coop_claim_choice');
  const account = await accountSnapshot(db, userId);
  if (!account) return conflict(0);
  if (receipt.claimed_at !== null) {
    // Một xác nhận thất lạc có thể gửi lại nguyên bản lưu mà không phát thêm.
    if (sameAcknowledgement(receipt, account, baseRevision, saveJson)) return saved(account.revision, account.updated_at);
    return conflict(account.revision);
  }
  if (account.revision !== baseRevision) return conflict(account.revision);
  const before = JSON.parse(account.save_json);
  const after = JSON.parse(saveJson);
  const previousRole = roleEntry(before, receipt.role_id);
  const nextRole = roleEntry(after, receipt.role_id);
  if (!previousRole || !nextRole || previousRole.accountId !== nextRole.accountId ||
      !onlyRewardRoleChanged(before, after, receipt.role_id) ||
      !matchesNativeReward(previousRole, nextRole, reward, claim.choice)) {
    return jsonError(409, 'coop_claim_save_mismatch');
  }
  const [savedRole, claimedReward] = await db.batch([
    db.prepare(`UPDATE game_saves SET revision = revision + 1, save_json = ?, updated_at = ?
      WHERE user_id = ? AND revision = ? AND ${partyWriteGuard} AND EXISTS (SELECT 1 FROM game_coop_rewards
        WHERE id = ? AND user_id = ? AND choice IS ? AND claimed_at IS NULL)`)
      .bind(saveJson, now, userId, baseRevision, userId, guard, claim.claimId, userId, receipt.choice),
    db.prepare(`UPDATE game_coop_rewards SET claimed_at = ?, save_revision = ?, choice = ?
      WHERE id = ? AND user_id = ? AND claimed_at IS NULL AND changes() = 1`)
      .bind(now, baseRevision + 1, choice, claim.claimId, userId),
  ]);
  // Mỗi lệnh khớp tối đa một hàng. D1 có thể tính cả thay đổi do trigger vị trí.
  if (savedRole?.meta?.changes > 0 && claimedReward?.meta?.changes === 1) return saved(baseRevision + 1, now);
  const [current, freshReceipt] = await Promise.all([accountSnapshot(db, userId), lookup()]);
  if (freshReceipt && sameAcknowledgement(freshReceipt, current, baseRevision, saveJson)) return saved(current.revision, current.updated_at);
  return conflict(current?.revision ?? 0);
}
