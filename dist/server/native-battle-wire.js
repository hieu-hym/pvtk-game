// Định dạng từ 0018, 0022, 0061, 0184, 0376 và 0541 trong APK.
export const NATIVE_BATTLE = Object.freeze({
  start: 12504,
  update: 12506,
  plan: 12533,
  coop: 2,
  pk: 4,
  slots: 34,
  leftSlots: 20,
  maxRound: 30,
  planMs: 60_000,
  result: Object.freeze({ active: 0, left: 1, right: 2, roundLimit: 3, bothLose: 4 }),
});

const actorModel = Object.freeze({ npc: 1, monster: 2, player: 3, pet: 4, mercenary: 5, legion: 10, buddy: 11 });
const planTypes = ['none', 'attack', 'skill', 'item', 'escape'];
const utf8 = new TextEncoder();

function integer(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError(name);
  return value;
}

function actorPosition(value) {
  return integer(value, 0, NATIVE_BATTLE.slots - 1, 'Vị trí chiến đấu không hợp lệ.');
}

function bytesToBase64(bytes) {
  const chunks = [];
  for (let index = 0; index < bytes.length; index += 8_192) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + 8_192)));
  }
  return btoa(chunks.join(''));
}

function base64ToBytes(value, limit) {
  if (typeof value !== 'string' || value.length > 4 * Math.ceil(limit / 3)) throw new RangeError('Gói chiến đấu quá lớn.');
  const binary = atob(value);
  if (binary.length > limit) throw new RangeError('Gói chiến đấu quá lớn.');
  return Uint8Array.from(binary, byte => byte.charCodeAt(0));
}

class Writer {
  data = [];

  byte(value) {
    this.data.push(integer(value, -128, 255, 'Byte chiến đấu không hợp lệ.') & 255);
    return this;
  }

  short(value) {
    integer(value, -32_768, 65_535, 'Short chiến đấu không hợp lệ.');
    return this.byte(value >>> 8 & 255).byte(value & 255);
  }

  int(value) {
    integer(value, -2_147_483_648, 4_294_967_295, 'Int chiến đấu không hợp lệ.');
    return this.short(value >>> 16).short(value & 65_535);
  }

  long(value) {
    const number = BigInt(value);
    if (number < -(1n << 63n) || number >= 1n << 64n) throw new RangeError('Long chiến đấu không hợp lệ.');
    const bits = BigInt.asUintN(64, number);
    return this.int(Number(bits >> 32n)).int(Number(bits & 0xFFFFFFFFn));
  }

  raw(bytes) {
    for (const byte of bytes) this.data.push(byte);
    return this;
  }

  length(value) {
    integer(value, 0, 0xFFFFFF, 'Độ dài gói chiến đấu không hợp lệ.');
    return this.short(value >>> 8).byte(value & 255);
  }

  string(value) {
    this.length(value.length);
    for (let index = 0; index < value.length; index++) this.short(value.charCodeAt(index));
    return this;
  }

  utf(value) {
    const bytes = utf8.encode(value);
    return this.short(bytes.length).raw(bytes);
  }

  blob(bytes) {
    return this.length(bytes.length).raw(bytes);
  }

  bytes() {
    return Uint8Array.from(this.data);
  }

  frame(type, seq) {
    const frame = { type, bodyBase64: bytesToBase64(this.bytes()) };
    if (seq !== undefined) frame.seq = seq;
    return frame;
  }
}

class Reader {
  offset = 0;

  constructor(bytes) {
    this.data = bytes;
  }

  byte() {
    if (this.offset >= this.data.length) throw new RangeError('Gói lệnh chiến đấu chưa đầy đủ.');
    return this.data[this.offset++];
  }

  signedByte() {
    return this.byte() << 24 >> 24;
  }

  short() {
    return (this.byte() * 256 + this.byte()) << 16 >> 16;
  }

  subreader() {
    const length = this.byte() * 65_536 + this.byte() * 256 + this.byte();
    const end = this.offset + length;
    if (end > this.data.length) throw new RangeError('Gói lệnh chiến đấu chưa đầy đủ.');
    const result = new Reader(this.data.subarray(this.offset, end));
    this.offset = end;
    return result;
  }

  requireEnd(padding = 0) {
    if (this.offset === this.data.length) return;
    const tail = this.data.subarray(this.offset);
    if (tail.length <= padding && tail.every(byte => byte === 0)) return;
    throw new RangeError('Gói lệnh chiến đấu có dữ liệu thừa.');
  }
}

export function decodeNativePlan(bodyBase64) {
  const packet = new Reader(base64ToBytes(bodyBase64, 512));
  const round = integer(packet.byte(), 0, NATIVE_BATTLE.maxRound, 'Lượt chiến đấu không hợp lệ.');
  const count = integer(packet.byte(), 1, NATIVE_BATTLE.slots, 'Số lệnh chiến đấu không hợp lệ.');
  const positions = new Set();
  const plans = [];
  let nativePadding = 0;
  for (let index = 0; index < count; index++) {
    const position = actorPosition(packet.byte());
    if (positions.has(position)) throw new RangeError('Vị trí đã có lệnh chiến đấu.');
    positions.add(position);
    const command = packet.subreader();
    nativePadding = Math.max(nativePadding, command.data.length);
    const opcode = integer(command.byte(), 0, planTypes.length - 1, 'Lệnh chiến đấu không hợp lệ.');
    const kind = planTypes[opcode];
    const plan = { position, kind, raw: [...command.data] };
    if (kind === 'attack' || kind === 'item') plan.targetPosition = actorPosition(command.signedByte());
    if (kind === 'skill') {
      plan.targetPosition = integer(command.signedByte(), -1, NATIVE_BATTLE.slots - 1, 'Mục tiêu kỹ năng không hợp lệ.');
      plan.skillId = integer(command.short(), 1, 32_767, 'Mã kỹ năng không hợp lệ.');
    }
    if (kind === 'item') plan.slot = integer(command.signedByte(), 0, 127, 'Ô vật phẩm không hợp lệ.');
    command.requireEnd();
    plans.push(plan);
  }
  // putLength có thể giữ đệm từ lệnh dài trước đó khi lệnh cuối ngắn hơn.
  packet.requireEnd(nativePadding);
  return { round, plans };
}

function writeModel(writer, actor) {
  const {
    id, modelType = actorModel.player, name = '', position, hp, maxHp, mp, maxMp,
    statusBits = 0, icon1 = 0, icon2 = 0, icon3 = 0, bornStatus = 0, keepoutAttackTime = 0, iconPet = 0,
  } = actor;
  writer.int(integer(id, 1, 2_147_483_647, 'Mã nhân vật chiến đấu không hợp lệ.'))
    .byte(integer(modelType, 1, 11, 'Loại nhân vật chiến đấu không hợp lệ.'))
    .string(name).byte(actorPosition(position)).int(hp).int(maxHp).int(mp).int(maxMp).long(statusBits);
  if (modelType === actorModel.buddy) {
    writer.long(actor.buddyId).long(icon1).string(actor.bagIcon).byte(actor.buddyType);
  } else {
    writer.long(icon1);
    if (![actorModel.npc, actorModel.monster, actorModel.pet].includes(modelType)) writer.long(icon2).long(icon3);
  }
  if (modelType === actorModel.mercenary) writer.short(actor.mercenaryId).byte(actor.isMercenaryRole ? 1 : 0);
  writer.long(bornStatus).int(keepoutAttackTime);
  // Bộ đọc 0541 cần đủ trận hình trước trường hình thú cưng.
  const formation = actor.formation;
  writer.byte(formation ? 1 : 0);
  if (formation) {
    writer.byte(formation.type).int(formation.id).byte(formation.skillId).byte(formation.level)
      .string(formation.name).byte(formation.iconIndex ?? 0);
    for (let index = 0; index < 3; index++) {
      const [power, value] = formation.powers[index] ?? [0, 0];
      writer.short(power).short(value);
    }
    writer.byte(formation.teamcount ?? 1).byte(1);
  }
  writer.short(iconPet);
  // ID thú cưng của người xem trùng ID chủ. Chỉ gói của người xem có trường này.
  if (actor.localPet) {
    if (modelType !== actorModel.pet) throw new RangeError('Thú cưng chiến đấu không hợp lệ.');
    writer.int(0);
  }
  if (actor.localLegionId !== undefined) {
    if (modelType !== actorModel.legion) throw new RangeError('Quân đoàn chiến đấu không hợp lệ.');
    writer.int(actor.localLegionId);
  }
}

export function encodeBattleStart({ battleId = 0, type, result = 0, round = 0, remainingMs, waitStatus = 0, nextGroupId = -1, actors, seq }) {
  if (type !== NATIVE_BATTLE.pk && type !== NATIVE_BATTLE.coop) throw new RangeError('Loại trận đấu không hợp lệ.');
  const writer = new Writer().int(battleId).byte(type).byte(result).byte(round).int(remainingMs).int(waitStatus).int(nextGroupId)
    .byte(integer(actors.length, 1, NATIVE_BATTLE.slots, 'Đội hình chiến đấu không hợp lệ.'));
  for (const actor of actors) writeModel(writer, actor);
  return writer.frame(NATIVE_BATTLE.start, seq);
}

function writeEffect(writer, effect) {
  const { position, value, flags = 0, animationId = 0, scope } = effect;
  const widthFlag = Math.abs(value) > 30_000 ? 8_192 : Math.abs(value) > 120 ? 4_096 : 2_048;
  const encodedFlags = (flags & ~0x3C00) | widthFlag | (animationId ? 1_024 : 0);
  writer.byte(scope === 'self' ? 34 : 33).byte(actorPosition(position)).short(encodedFlags);
  if (widthFlag === 8_192) writer.int(value);
  else if (widthFlag === 4_096) writer.short(value);
  else writer.byte(value);
  if (animationId) writer.short(animationId);
}

export function encodeBattleControl(control) {
  const writer = new Writer();
  if (control.type === 'escape') {
    return writer.byte(32).byte(actorPosition(control.position)).byte(control.success ? 1 : 0).bytes();
  }
  if (control.type === 'effect') {
    writeEffect(writer, control);
    return writer.bytes();
  }
  if (control.type !== 'skill') throw new RangeError('Hoạt ảnh chiến đấu không hợp lệ.');
  const {
    position, targetPosition, area = -1, attackPosition, animeType, animeId, anime2 = 0, name, effects = [],
  } = control;
  const flags = (area >= 0 ? 1 : 0) | (name == null ? 0 : 2) | (anime2 > 0 ? 4 : 0);
  const data = new Writer().byte(integer(targetPosition, -1, NATIVE_BATTLE.slots - 1, 'Vị trí mục tiêu không hợp lệ.')).byte(flags);
  if (area >= 0) data.byte(area);
  data.byte(attackPosition).byte(animeType).short(animeId);
  if (anime2 > 0) data.short(anime2);
  if (name != null) data.utf(name);

  writer.byte(31).byte(actorPosition(position)).short(data.data.length).raw(data.bytes())
    .byte(integer(effects.length, 0, 127, 'Quá nhiều hiệu ứng cho một đòn.'));
  for (const effect of effects) {
    if (effect == null) writer.byte(0);
    else writeEffect(writer, effect);
  }
  return writer.bytes();
}

// APK 0184 chỉ dùng vị trí ở ô của diễn viên, mục tiêu và diễn viên nhận hiệu ứng.
function remapControl(bytes, offset, mapPosition) {
  const type = bytes[offset++];
  if (type === 0) return offset;
  if (type < 31 || type > 34) throw new RangeError('Loại hoạt ảnh chiến đấu không hợp lệ.');
  bytes[offset] = mapPosition(bytes[offset]);
  offset++;
  if (type === 32) return offset + 1;
  if (type === 33 || type === 34) {
    const flags = bytes[offset] * 256 + bytes[offset + 1];
    const width = flags & 0x2000 ? 4 : flags & 0x1000 ? 2 : flags & 0x0800 ? 1 : 0;
    return offset + 2 + width + (flags & 0x0400 ? 2 : 0);
  }
  const length = bytes[offset] * 256 + bytes[offset + 1];
  offset += 2;
  if (length > 0) bytes[offset] = mapPosition(bytes[offset]);
  offset += length;
  const effects = bytes[offset++];
  for (let index = 0; index < effects; index++) offset = remapControl(bytes, offset, mapPosition);
  return offset;
}

export function remapBattleControlPositions(control, mapPosition) {
  const bytes = typeof control === 'string' ? base64ToBytes(control, 65_535)
    : control instanceof Uint8Array ? Uint8Array.from(control) : encodeBattleControl(control);
  if (remapControl(bytes, 0, mapPosition) !== bytes.length) {
    throw new RangeError('Độ dài hoạt ảnh chiến đấu không hợp lệ.');
  }
  return bytes;
}

export function encodeBattleUpdate({ result = 0, round, remainingMs, waitStatus = 0, actors, controls = [], seq }) {
  const writer = new Writer().byte(1).byte(result).byte(round).int(remainingMs).int(waitStatus)
    .byte(integer(actors.length, 1, NATIVE_BATTLE.slots, 'Đội hình chiến đấu không hợp lệ.'));
  for (const actor of actors) {
    writer.byte(actorPosition(actor.position)).int(actor.hp).int(actor.mp).long(actor.statusBits ?? 0)
      .int(actor.battleIntValue ?? 0).int(actor.keepoutAttackTime ?? 0).string(actor.message ?? '');
  }
  writer.byte(integer(controls.length, 0, 127, 'Quá nhiều hoạt ảnh chiến đấu.'));
  for (const control of controls) {
    const bytes = typeof control === 'string' ? base64ToBytes(control, 65_535)
      : control instanceof Uint8Array ? control : encodeBattleControl(control);
    integer(bytes.length, 1, 65_535, 'Gói hoạt ảnh quá lớn hoặc trống.');
    writer.blob(bytes);
  }
  // Không điều chỉnh công trạng hoặc lính đánh thuê qua gói kết thúc này.
  if (result !== NATIVE_BATTLE.result.active) writer.byte(0).byte(1).byte(1).byte(0);
  return writer.frame(NATIVE_BATTLE.update, seq);
}

export function encodeBattleWaiting(waitStatus, seq) {
  return new Writer().byte(0).byte(2).int(waitStatus).frame(NATIVE_BATTLE.update, seq);
}
