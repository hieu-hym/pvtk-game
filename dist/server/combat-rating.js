  var combatRatingRevision = "local-rating-v2";
  var COMBAT_RATING_MULTIPLIER = 100;
  var MAX_COMBAT_RATING = 2147483647;
  function scoreCombatStats(stats, skillLevels = 0) {
    const v = (key2) => {
      const value = Number(stats[key2] ?? 0);
      if (!Number.isFinite(value)) throw Error("Invalid combat rating input: " + key2);
      return Math.max(0, value);
    };
    const sum = (keys2) => keys2.reduce((n, key2) => n + v(key2), 0);
    const physical = Math.max(v("ATK_STR_NEARBY"), v("ATK_STR_RANGE"), v("ATK_AGI_NEARBY"), v("ATK_AGI_RANGE"));
    const weapon = (v("ATK_MIN") + v("ATK_MAX")) / 2, attacks = Math.min(99, v("ATK_TIME"));
    const rows = [
      ["offense", "输出", Math.max(physical + weapon * attacks, v("ATK_MAGIC")) / 100, "max（最高物理Tấn công＋武器平均伤害×Tấn công次数，魔法Tấn công）÷100"],
      ["survival", "生存", v("HPMAX") / 20 + v("MPMAX") / 40 + (sum(["DEF_STR_NEARBY", "DEF_STR_RANGE", "DEF_AGI_NEARBY", "DEF_AGI_RANGE"]) / 2 + v("DEF_MAGIC")) / 100 + v("DEF_FIELD") / 20, "Giới hạn sinh lực÷20＋Giới hạn pháp lực÷40＋（平均劈砍Phòng thủ＋平均穿刺Phòng thủ＋魔防）÷100＋Pháp lực护盾÷20"],
      ["technique", "Chiến đấu属性", sum(["HIT_RATE", "HIT_MAGIC", "DODGE", "CRITICAL", "BLOCK", "INSIGHT", "WIL"]) / 5 + v("SPEED") / 20 + sum(["BRK_ARMOR", "MAGIC_PENETRATION"]) / 50 + sum(["TOUGH", "IGNORE_BACK", "IGNORE_MAGIC_BACK", "IGNORE_BLOCK", "IGNORE_INSIGHT", "IGNORE_WIL", "IGNORE_TOUCH"]) / 5 + Math.min(100, v("FORCE_HIT")) * 10 + sum(["LIFE_ABSORPTION", "MANA_ABSORPTION", "HEAL_RECOVERY", "MANA_RECOVERY"]) / 10, "（Chính xác＋魔命＋闪避＋致命＋Đỡ đòn＋洞察＋Kháng trạng thái）÷5＋出手÷20＋（Phá giáp＋魔穿）÷50＋（伤免＋六类无视）÷5＋强制Chính xác×10＋（吸血＋吸蓝＋回血＋回蓝）÷10"],
      ["skills", "主动／自动Kỹ năng", Math.max(0, Number.isFinite(skillLevels) ? skillLevels : 0) * 10, "当前有效的主动与自动Kỹ năngCấp độ合计×10；被动Kỹ năng通过面板计分"]
    ];
    const parts2 = rows.map(([id, name, value, formula]) => ({ id, name, score: Math.min(MAX_COMBAT_RATING, Math.floor(value) * COMBAT_RATING_MULTIPLIER), formula }));
    const raw = parts2.reduce((n, p) => n + p.score, 0);
    return { revision: combatRatingRevision, multiplier: COMBAT_RATING_MULTIPLIER, total: Math.min(MAX_COMBAT_RATING, raw), capped: raw > MAX_COMBAT_RATING || rows.some((row) => Math.floor(row[2]) * COMBAT_RATING_MULTIPLIER > MAX_COMBAT_RATING), parts: parts2 };
  }

export { scoreCombatStats };
