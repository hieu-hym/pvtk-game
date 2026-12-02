(() => {
 'use strict';
 // Trạng thái, giao thức và kết quả trợ chiến từ mã quân đoàn gốc.
 window.createOfflineLegionRuntime = deps => {
 const {data,Writer,activePet,petAttributes,hpMax,mpMax,pushCharacterFeatures,playerDetail,bagPacket,skillList,encodeWithSchema,protobuf,withFormation}=deps;
  // lib/legion-state.mjs
  const legionData = data;
  var legionRevision = legionData.revision;
  var rosters = /* @__PURE__ */ new WeakMap();
  function bindLegionRoster(characters) {
    for (const role of characters) rosters.set(role, characters);
  }
  function legionRoster(p) {
    return (rosters.get(p) || []).filter((r) => r.accountId === p.accountId && r.id !== p.id);
  }
  function legionState(p) {
    const source = p.legion || {}, valid = new Set(legionRoster(p).map((r) => r.id)), formations = {};
    for (const template of legionData.formations) {
      const used = /* @__PURE__ */ new Set();
      formations[template.id] = template.slots.map((slot, i2) => {
        const id = source.formations?.[template.id]?.[i2];
        if (!valid.has(id) || used.has(id)) return 0;
        used.add(id);
        return id;
      });
    }
    return { activeId: legionData.formations.some((f) => f.id === source.activeId) ? source.activeId : 1, formations };
  }
  function activeLegionMembers(p) {
    const state2 = legionState(p), template = legionData.formations.find((f) => f.id === state2.activeId), roster = legionRoster(p);
    return template.slots.flatMap((slot, i2) => {
      const role = roster.find((r) => r.id === state2.formations[state2.activeId][i2]);
      return role && p.level >= slot.unlockLevel ? [{ role, index: slot.index, legionId: state2.activeId }] : [];
    });
  }
  var head = (p) => ({ id: p.id, sex: p.sex || 0, vocation: p.job || 0, camp: p.race || 0, level: p.level });
  function legionInfo(p) {
    const state2 = legionState(p), roster = legionRoster(p);
    return {
      legionInfos: legionData.formations.map((f) => ({ legionId: f.id, battle: f.id === state2.activeId, infos: f.slots.map((slot, i2) => {
        const role = roster.find((r) => r.id === state2.formations[f.id][i2]);
        return { ...slot, ...role ? { headInfo: head(role) } : {} };
      }) })),
      actorInfos: roster.map((r) => ({ actorId: r.id, name: r.name, job: r.job || 0, level: r.level, icon1: r.icon1 || "0", icon2: r.icon2 || "0", icon3: r.icon3 || "0", legionIds: legionData.formations.filter((f) => state2.formations[f.id].includes(r.id)).map((f) => f.id) }))
    };
  }
  function changeLegionFormation(p, { type, legionId, index, actorId = 0 }) {
    const template = legionData.formations.find((f) => f.id === legionId), slot = template?.slots.find((s) => s.index === index);
    if (!slot || ![1, 2].includes(type)) throw Error("Quân đoàn hoặc ô đội hình không tồn tại.");
    if (p.level < slot.unlockLevel) throw Error(`Cần nhân vật chính đạt cấp ${slot.unlockLevel} để mở ô này.`);
    const state2 = legionState(p), position = template.slots.indexOf(slot), current2 = state2.formations[legionId][position];
    if (type === 1) {
      const role = legionRoster(p).find((r) => r.id === actorId);
      if (!role) throw Error("Chỉ có thể thêm nhân vật khác trong cùng bản lưu.");
      if (current2 || state2.formations[legionId].includes(actorId)) throw Error("Ô này đã có người hoặc nhân vật đã thuộc quân đoàn.");
      state2.formations[legionId][position] = actorId;
      p.legion = state2;
      return { type, legionId, index, actorId, headInfo: head(role) };
    }
    if (!current2) throw Error("Ô này đang trống.");
    state2.formations[legionId][position] = 0;
    p.legion = state2;
    return { type, legionId, index, actorId: current2 };
  }
  function selectLegion(p, id) {
    if (!legionData.formations.some((f) => f.id === id)) throw Error("Quân đoàn không tồn tại.");
    const state2 = legionState(p);
    state2.activeId = id;
    p.legion = state2;
    return { legionId: id };
  }

  // lib/legion-packets.mjs
  function legionAppearance(w, p) {
    const members = activeLegionMembers(p);
    w.byte(members.length);
    for (const { role, index } of members) {
      w.byte(index).int(role.id).long(role.icon1 || 0).long(role.icon2 || 0).long(role.icon3 || 0);
      const pet = activePet(role);
      if (!pet) w.byte(-1);
      else w.byte(0).string(window.pvDisplayText?.(pet.name) ?? pet.name).long(pet.icon).short(pet.headIcon || 0).long(Math.max(0, pet.expiresAt - Date.now()));
    }
    return w;
  }
  // lib/legion-service.mjs
  var LEGION_TRAILER = 1279608625;
  var encodeLegion = (type, data3) => encodeWithSchema(type, data3, legionData.schemas);
  var decodeLegion = (type, bytes2) => protobuf(bytes2, type, legionData.schemas);
  function legionVitals(p) {
    return { infos: activeLegionMembers(p).map(({ role: r }) => {
      const pet = activePet(r), max = pet ? petAttributes(r, pet) : null;
      return { actorId: r.id, hp: r.hp, maxHp: hpMax(r), mp: r.mp, maxMp: mpMax(r), petHp: pet?.hp || 0, petMaxHp: max?.hp || 0, petMp: pet?.mp || 0, petMaxMp: max?.mp || 0 };
    }) };
  }
  function pushLegionMembers(p, send, { appearance = true } = {}) {
    return withFormation(p, () => {
    const members = activeLegionMembers(p), w = new Writer().byte(members.length);
    for (const { role } of members) {
      pushCharacterFeatures(role, send);
      w.int(role.id);
      playerDetail(w, role, { includeLegion: false });
      bagPacket(w, role);
      skillList(w, role);
    }
    send(10030, w);
    send(31058, encodeLegion("s2c_LegionActorHp", legionVitals(p)));
    if (appearance) send(15601, legionAppearance(new Writer().int(p.id), p));
    });
  }
  function legionSnapshot(p) {
    return { role: p.id, revision: legionData.revision, ...legionInfo(p), state: legionState(p), pending: legionData.pending };
  }
  function handleLegion(type, r, context, { store: store2, send, log: log2 }) {
    const p = context.role;
    if (!p || ![31051, 31053, 31055, 90017].includes(type)) return false;
    if (type === 31051) {
      send(31052, encodeLegion("s2c_LegionInfo", legionInfo(p)));
      if (!context.battle) pushLegionMembers(p, send);
      return true;
    }
    if (type === 90017) {
      if (!context.battle) pushLegionMembers(p, send);
      send(type, new Writer().string(JSON.stringify({ ...legionSnapshot(p), ready: !context.battle&&!window.worldolNativeBattle?.active })));
      return true;
    }
    const previous = structuredClone(p.legion);
    let response;
    try {
      if (context.battle||window.worldolNativeBattle?.active) throw Error("Kết thúc trận đấu trước khi chỉnh quân đoàn.");
      const value = decodeLegion(type === 31053 ? "c2s_LegionFormation" : "c2s_LegionBattle", r.b.subarray(r.pos));
      response = type === 31053 ? changeLegionFormation(p, value) : selectLegion(p, value.legionId);
      store2.save();
    } catch (error) {
      if (previous === void 0) delete p.legion;
      else p.legion = previous;
      send(10509, new Writer().byte(2).string(error.message));
      send(31052, encodeLegion("s2c_LegionInfo", legionInfo(p)));
      log2("legion-rejected", { role: p.id, type, error: error.message });
      return true;
    }
    send(type + 1, encodeLegion(type === 31053 ? "s2c_LegionFormation" : "s2c_LegionBattle", response));
    pushLegionMembers(p, send);
    log2("legion-updated", { role: p.id, type, legionId: response.legionId, index: response.index, actorId: response.actorId });
    return true;
  }
  function legionBattleMembers(p) {
    return activeLegionMembers(p).map(({ role: r }) => {
      const pet = activePet(r), max = pet ? petAttributes(r, pet) : null;
      return { id: r.id, hp: r.hp, mp: r.mp, hpMax: hpMax(r), mpMax: mpMax(r), petUid: pet && pet.hp > 0 ? pet.uid : null, petHpMax: max?.hp || 0, petMpMax: max?.mp || 0 };
    });
  }
  function readLegionResult(r, p, battle) {
    const expected = battle.legion || [];
    if (!expected.length) return [];
    if (r.int() !== LEGION_TRAILER || r.byte() !== expected.length) throw Error("Kết quả chiến đấu của quân đoàn chưa đầy đủ.");
    const seen = /* @__PURE__ */ new Set(), rows = [];
    for (let i2 = 0; i2 < expected.length; i2++) {
      const id = r.int(), hp = r.int(), mp = r.int(), hasPet = r.bool(), member = expected.find((m) => m.id === id), role = legionRoster(p).find((m) => m.id === id);
      if (!member || !role || seen.has(id) || hasPet !== !!member.petUid || role.hp !== member.hp || role.mp !== member.mp || hp < 0 || hp > member.hpMax || mp < 0 || mp > member.mpMax) throw Error("Thành viên quân đoàn hoặc HP và MP đã thay đổi từ lúc bắt đầu trận.");
      seen.add(id);
      const row = { role, hp, mp };
      if (hasPet) {
        const pet = activePet(role), petHP = r.int(), petMP = r.int();
        if (!pet || pet.uid !== member.petUid || petHP < 0 || petHP > member.petHpMax || petMP < 0 || petMP > member.petMpMax) throw Error("Thiếu dữ liệu trạng thái thú cưng của quân đoàn.");
        Object.assign(row, { pet, petHP, petMP });
      }
      rows.push(row);
    }
    return rows;
  }


 return {bindLegionRoster,legionRoster,legionState,activeLegionMembers,legionInfo,changeLegionFormation,selectLegion,legionAppearance,pushLegionMembers,legionSnapshot,handleLegion,legionBattleMembers,readLegionResult};
 };
})();
