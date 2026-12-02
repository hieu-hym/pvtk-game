// Dùng cùng các trường ngoại hình như bộ ghép hình của client.
export function createRoleAppearance(model, bagSlots, Long) {
  const icon = value => {
    const text = String(value ?? 0);
    const parsed = /^-?\d{1,20}$/.test(text) ? Long.fromString(text) : Long.ZERO;
    return Long.fromBits(parsed.low, parsed.high);
  };
  const bits = mask => 32 - Math.clz32(mask);

  function defaultHandsAndFeet(value) {
    value.low |= 1 << model.OFFSET_HAND_STYLE;
    value.low |= 1 << model.OFFSET_FEET_STYLE;
    return value;
  }

  function copyAppearanceValue (e, t, i, o, n, a, r) {
    var s = r ? t.high : t.low,
      l = (s >> i) & o;
    return (
      l > 0 &&
        (r
          ? ((e.high &= ~(o << i)), (e.high |= (l & o) << i))
          : ((e.low &= ~(o << i)), (e.low |= (l & o) << i)),
        n >= 0 &&
          ((l = (t.low >> n) & a),
          (e.low &= ~(a << n)),
          (e.low |= (l & a) << n))),
      e
    );
  }

  function applyFashion () {
    if (
      ((this.icon3.low &= ~(
        model.LEN_FASH_ADD << model.OFFSET_FASH_ADD
      )),
      null != this.bag)
    ) {
      var e = this.bag.getItem(bagSlots.ARMOR_FASHION_POS);
      if (null != e) {
        if (e.illusionItemId) {
          var i = this.getIllusionItem(e.illusionItemId, e);
          i && (e = i);
        }
        if (1 != e.isTimeItem() || 1 != e.isExpired()) {
          var o = e.fashIcon1,
            n = e.fashIcon2,
            a = e.fashIcon3,
            r = model;
          if (o && !o.isZero()) {
            var l = (o.low >> r.OFFSET_HAIR_STYLE) & r.LEN_HAIR_STYLE,
              u = (o.high >> r.OFFSET_HAIR_ADD) & r.LEN_HAIR_ADD;
            (l > 0 || u > 0) &&
              ((this.icon1.low &= ~(
                r.LEN_HAIR_STYLE << r.OFFSET_HAIR_STYLE
              )),
              (this.icon1.low &= ~(
                r.LEN_HAIR_COLOR << r.OFFSET_HAIR_COLOR
              )),
              (this.icon1.high &= ~(
                r.LEN_HAIR_ADD << r.OFFSET_HAIR_ADD
              )));
            var d = (o.low >> r.OFFSET_FACE_STYLE) & r.LEN_FACE_STYLE,
              p = (o.high >> r.OFFSET_FACE_ADD) & r.LEN_FACE_ADD;
            (d > 0 || p > 0) &&
              ((this.icon1.low &= ~(
                r.LEN_FACE_STYLE << r.OFFSET_FACE_STYLE
              )),
              (this.icon1.high &= ~(
                r.LEN_FACE_ADD << r.OFFSET_FACE_ADD
              )));
            var c = (o.low >> r.OFFSET_HAND_STYLE) & r.LEN_HAND_STYLE,
              h = (o.high >> r.OFFSET_HAND_ADD) & r.LEN_HAND_ADD;
            (c > 0 || h > 0) &&
              ((this.icon1.low &= ~(
                r.LEN_HAND_STYLE << r.OFFSET_HAND_STYLE
              )),
              (this.icon1.low &= ~(
                r.LEN_HAND_COLOR << r.OFFSET_HAND_COLOR
              )),
              (this.icon1.high &= ~(
                r.LEN_HAND_ADD << r.OFFSET_HAND_ADD
              )));
            var f = (o.low >> r.OFFSET_FEET_STYLE) & r.LEN_FEET_STYLE,
              T = (o.high >> r.OFFSET_FEET_ADD) & r.LEN_FEET_ADD;
            (f > 0 || T > 0) &&
              ((this.icon1.low &= ~(
                r.LEN_FEET_STYLE << r.OFFSET_FEET_STYLE
              )),
              (this.icon1.low &= ~(
                r.LEN_FEET_COLOR << r.OFFSET_FEET_COLOR
              )),
              (this.icon1.high &= ~(
                r.LEN_FEET_ADD << r.OFFSET_FEET_ADD
              )));
            var E = (o.low >> r.OFFSET_HELMET_STYLE) & r.LEN_HELMET_STYLE,
              y = (o.high >> r.OFFSET_HELMET_ADD) & r.LEN_HELMET_ADD;
            ((E > 0 || y > 0) &&
              ((this.icon1.low &= ~(
                r.LEN_HELMET_STYLE << r.OFFSET_HELMET_STYLE
              )),
              (this.icon1.low &= ~(
                r.LEN_HELMET_COLOR << r.OFFSET_HELMET_COLOR
              )),
              (this.icon1.high &= ~(
                r.LEN_HELMET_ADD << r.OFFSET_HELMET_ADD
              ))),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_HAIR_STYLE,
                model.LEN_HAIR_STYLE,
                model.OFFSET_HAIR_COLOR,
                model.LEN_HAIR_COLOR,
              )),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_HAIR_ADD,
                model.LEN_HAIR_ADD,
                model.OFFSET_HAIR_COLOR,
                model.LEN_HAIR_COLOR,
                !0,
              )),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_FACE_STYLE,
                model.LEN_FACE_STYLE,
                -1,
                -1,
              )),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_FACE_ADD,
                model.LEN_FACE_ADD,
                -1,
                -1,
                !0,
              )),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_HAND_STYLE,
                model.LEN_HAND_STYLE,
                model.OFFSET_HAND_COLOR,
                model.LEN_HAND_COLOR,
              )),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_HAND_ADD,
                model.LEN_HAND_ADD,
                model.OFFSET_HAND_COLOR,
                model.LEN_HAND_COLOR,
                !0,
              )),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_FEET_STYLE,
                model.LEN_FEET_STYLE,
                model.OFFSET_FEET_COLOR,
                model.LEN_FEET_COLOR,
              )),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_FEET_ADD,
                model.LEN_FEET_ADD,
                model.OFFSET_FEET_COLOR,
                model.LEN_FEET_COLOR,
                !0,
              )),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_HELMET_STYLE,
                model.LEN_HELMET_STYLE,
                model.OFFSET_HELMET_COLOR,
                model.LEN_HELMET_COLOR,
              )),
              (this.icon1 = copyAppearanceValue(
                this.icon1,
                o,
                model.OFFSET_HELMET_ADD,
                model.LEN_HELMET_ADD,
                model.OFFSET_HELMET_COLOR,
                model.LEN_HELMET_COLOR,
                !0,
              )));
          }
          if (n && !n.isZero()) {
            var g =
                (n.low >> model.OFFSET_SHOULDER_STYLE) &
                model.LEN_SHOULDER_STYLE,
              v =
                (n.low >> model.OFFSET_SHOULDER_ADD) &
                model.LEN_SHOULDER_ADD,
              S =
                (n.high >> model.OFFSET_SHOULDER_ADD_2) &
                model.LEN_SHOULDER_ADD_2;
            ((g > 0 || v > 0 || S > 0) &&
              ((this.icon2.low &= ~(
                model.LEN_SHOULDER_STYLE <<
                model.OFFSET_SHOULDER_STYLE
              )),
              (this.icon2.low &= ~(
                model.LEN_SHOULDER_COLOR <<
                model.OFFSET_SHOULDER_COLOR
              )),
              (this.icon2.low &= ~(
                model.LEN_SHOULDER_ADD <<
                model.OFFSET_SHOULDER_ADD
              )),
              (this.icon2.high &= ~(
                model.LEN_SHOULDER_ADD_2 <<
                model.OFFSET_SHOULDER_ADD_2
              ))),
              (this.icon2 = copyAppearanceValue(
                this.icon2,
                n,
                model.OFFSET_SHOULDER_STYLE,
                model.LEN_SHOULDER_STYLE,
                model.OFFSET_SHOULDER_COLOR,
                model.LEN_SHOULDER_COLOR,
              )),
              (this.icon2 = copyAppearanceValue(
                this.icon2,
                n,
                model.OFFSET_SHOULDER_ADD,
                model.LEN_SHOULDER_ADD,
                -1,
                -1,
              )),
              (this.icon2 = copyAppearanceValue(
                this.icon2,
                n,
                model.OFFSET_SHOULDER_ADD_2,
                model.LEN_SHOULDER_ADD_2,
                -1,
                -1,
                !0,
              )));
            var I =
                (n.low >> model.OFFSET_LWEAPON_STYLE) &
                model.LEN_LWEAPON_STYLE,
              m =
                (n.high >> model.OFFSET_LWEAPON_ADD) &
                model.LEN_LWEAPON_ADD,
              A =
                (n.low >> model.OFFSET_RWEAPON_STYLE) &
                model.LEN_RWEAPON_STYLE,
              C =
                (n.high >> model.OFFSET_RWEAPON_ADD) &
                model.LEN_RWEAPON_ADD;
            ((I > 0 || A > 0 || m > 0 || C > 0) &&
              ((this.icon2.low &= ~(
                model.LEN_LWEAPON_STYLE <<
                model.OFFSET_LWEAPON_STYLE
              )),
              (this.icon2.high &= ~(
                model.LEN_LWEAPON_ADD <<
                model.OFFSET_LWEAPON_ADD
              )),
              (this.icon2.low &= ~(
                model.LEN_LWEAPON_COLOR <<
                model.OFFSET_LWEAPON_COLOR
              )),
              (this.icon2.low &= ~(
                model.LEN_RWEAPON_STYLE <<
                model.OFFSET_RWEAPON_STYLE
              )),
              (this.icon2.high &= ~(
                model.LEN_RWEAPON_ADD <<
                model.OFFSET_RWEAPON_ADD
              )),
              (this.icon2.low &= ~(
                model.LEN_RWEAPON_COLOR <<
                model.OFFSET_RWEAPON_COLOR
              ))),
              (this.icon2 = copyAppearanceValue(
                this.icon2,
                n,
                model.OFFSET_LWEAPON_STYLE,
                model.LEN_LWEAPON_STYLE,
                model.OFFSET_LWEAPON_COLOR,
                model.LEN_LWEAPON_COLOR,
              )),
              (this.icon2 = copyAppearanceValue(
                this.icon2,
                n,
                model.OFFSET_LWEAPON_ADD,
                model.LEN_LWEAPON_ADD,
                model.OFFSET_LWEAPON_COLOR,
                model.LEN_LWEAPON_COLOR,
                !0,
              )),
              (this.icon2 = copyAppearanceValue(
                this.icon2,
                n,
                model.OFFSET_RWEAPON_STYLE,
                model.LEN_RWEAPON_STYLE,
                model.OFFSET_RWEAPON_COLOR,
                model.LEN_RWEAPON_COLOR,
              )),
              (this.icon2 = copyAppearanceValue(
                this.icon2,
                n,
                model.OFFSET_RWEAPON_ADD,
                model.LEN_RWEAPON_ADD,
                model.OFFSET_RWEAPON_COLOR,
                model.LEN_RWEAPON_COLOR,
                !0,
              )),
              (this.icon2 = copyAppearanceValue(
                this.icon2,
                n,
                model.OFFSET_WEAPON_FLASH,
                model.LEN_WEAPON_FLASH,
                -1,
                -1,
              )));
          }
          if (a && !a.isZero()) {
            var P =
                (a.low >> model.OFFSET_BACK_STYLE) &
                model.LEN_BACK_STYLE,
              R =
                (a.low >> model.OFFSET_BACK_ADD) &
                model.LEN_BACK_ADD,
              O =
                (a.high >> model.OFFSET_BACK_ADD_2) &
                model.LEN_BACK_ADD_2;
            (P > 0 || R > 0 || O > 0) &&
              ((this.icon3.low &= ~(
                model.LEN_BACK_STYLE <<
                model.OFFSET_BACK_STYLE
              )),
              (this.icon3.low &= ~(
                model.LEN_BACK_COLOR <<
                model.OFFSET_BACK_COLOR
              )),
              (this.icon3.low &= ~(
                model.LEN_BACK_ADD << model.OFFSET_BACK_ADD
              )),
              (this.icon3.high &= ~(
                model.LEN_BACK_ADD_2 <<
                model.OFFSET_BACK_ADD_2
              )));
            var N =
                (a.low >> r.OFFSET_CLOTHES_STYLE) & r.LEN_CLOTHES_STYLE,
              M = (a.high >> r.OFFSET_CLOTHES_ADD) & r.LEN_CLOTHES_ADD;
            (N > 0 || M > 0) &&
              ((this.icon3.low &= ~(
                r.LEN_CLOTHES_STYLE << r.OFFSET_CLOTHES_STYLE
              )),
              (this.icon3.low &= ~(
                r.LEN_CLOTHES_COLOR << r.OFFSET_CLOTHES_COLOR
              )),
              (this.icon3.high &= ~(
                r.LEN_CLOTHES_ADD << r.OFFSET_CLOTHES_ADD
              )));
            var L =
                (a.low >> r.OFFSET_TROUSERS_STYLE) & r.LEN_TROUSERS_STYLE,
              w = (a.high >> r.OFFSET_TROUSERS_ADD) & r.LEN_TROUSERS_ADD;
            (L > 0 || w > 0) &&
              ((this.icon3.low &= ~(
                r.LEN_TROUSERS_STYLE << r.OFFSET_TROUSERS_STYLE
              )),
              (this.icon3.low &= ~(
                r.LEN_TROUSERS_COLOR << r.OFFSET_TROUSERS_COLOR
              )),
              (this.icon3.high &= ~(
                r.LEN_TROUSERS_ADD << r.OFFSET_TROUSERS_ADD
              )));
            var b =
                (a.low >> r.OFFSET_TRANSPORT_STYLE) &
                r.LEN_TRANSPORT_STYLE,
              x = (a.low >> r.OFFSET_TRANSPORT_ADD) & r.LEN_TRANSPORT_ADD,
              D =
                (a.low >> r.OFFSET_TRANSPORT_ADD_2) &
                r.LEN_TRANSPORT_ADD_2,
              B =
                (a.high >> r.OFFSET_TRANSPORT_ADD_3) &
                r.LEN_TRANSPORT_ADD_3;
            ((b > 0 || x > 0 || D > 0 || B > 0) &&
              ((this.icon3.low &= ~(
                r.LEN_TRANSPORT_STYLE << r.OFFSET_TRANSPORT_STYLE
              )),
              (this.icon3.low &= ~(
                r.LEN_TRANSPORT_COLOR << r.OFFSET_TRANSPORT_COLOR
              )),
              (this.icon3.low &= ~(
                r.LEN_TRANSPORT_ADD << r.OFFSET_TRANSPORT_ADD
              )),
              (this.icon3.low &= ~(
                r.LEN_TRANSPORT_ADD_2 << r.OFFSET_TRANSPORT_ADD_2
              )),
              (this.icon3.high &= ~(
                r.LEN_TRANSPORT_ADD_3 << r.OFFSET_TRANSPORT_ADD_3
              ))),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_BACK_STYLE,
                model.LEN_BACK_STYLE,
                model.OFFSET_BACK_COLOR,
                model.LEN_BACK_COLOR,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_BACK_ADD,
                model.LEN_BACK_ADD,
                -1,
                -1,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_BACK_ADD_2,
                model.LEN_BACK_ADD_2,
                -1,
                -1,
                !0,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_CLOTHES_STYLE,
                model.LEN_CLOTHES_STYLE,
                model.OFFSET_CLOTHES_COLOR,
                model.LEN_CLOTHES_COLOR,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_CLOTHES_ADD,
                model.LEN_CLOTHES_ADD,
                model.OFFSET_CLOTHES_COLOR,
                model.LEN_CLOTHES_COLOR,
                !0,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_TROUSERS_STYLE,
                model.LEN_TROUSERS_STYLE,
                model.OFFSET_TROUSERS_COLOR,
                model.LEN_TROUSERS_COLOR,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_TROUSERS_ADD,
                model.LEN_TROUSERS_ADD,
                model.OFFSET_TROUSERS_COLOR,
                model.LEN_TROUSERS_COLOR,
                !0,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_TRANSPORT_STYLE,
                model.LEN_TRANSPORT_STYLE,
                model.OFFSET_TRANSPORT_COLOR,
                model.LEN_TRANSPORT_COLOR,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_TRANSPORT_ADD,
                model.LEN_TRANSPORT_ADD,
                -1,
                -1,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_TRANSPORT_ADD_2,
                model.LEN_TRANSPORT_ADD_2,
                -1,
                -1,
              )),
              (this.icon3 = copyAppearanceValue(
                this.icon3,
                a,
                model.OFFSET_TRANSPORT_ADD_3,
                model.LEN_TRANSPORT_ADD_3,
                -1,
                -1,
                !0,
              )));
          }
          ((o && !o.isZero()) ||
            (n && !n.isZero()) ||
            (a && !a.isZero())) &&
            (this.icon3.low |=
              (1 & model.LEN_FASH_ADD) <<
              model.OFFSET_FASH_ADD);
        }
      }
    }
  }

  function composeIcons () {
    if (null != this.bag) {
      var e, t, i, o;
      if (
        ((this.icon1.low &= ~(
          model.LEN_HAND_STYLE << model.OFFSET_HAND_STYLE
        )),
        (this.icon1.high &= ~(
          model.LEN_HAND_ADD << model.OFFSET_HAND_ADD
        )),
        (this.icon1.low &= ~(
          model.LEN_HAND_COLOR << model.OFFSET_HAND_COLOR
        )),
        (this.icon1.low &= ~(
          model.LEN_FEET_STYLE << model.OFFSET_FEET_STYLE
        )),
        (this.icon1.high &= ~(
          model.LEN_FEET_ADD << model.OFFSET_FEET_ADD
        )),
        (this.icon1.low &= ~(
          model.LEN_FEET_COLOR << model.OFFSET_FEET_COLOR
        )),
        (this.icon1 = defaultHandsAndFeet(this.icon1)),
        (this.icon1.low &= ~(
          model.LEN_HELMET_STYLE <<
          model.OFFSET_HELMET_STYLE
        )),
        (this.icon1.high &= ~(
          model.LEN_HELMET_ADD << model.OFFSET_HELMET_ADD
        )),
        (this.icon1.low &= ~(
          model.LEN_HELMET_COLOR <<
          model.OFFSET_HELMET_COLOR
        )),
        (e = this.bag.getItem(bagSlots.ARMOR_HEAD_POS)),
        null != e &&
          e.icon > 0 &&
          ((t = e.icon - model.START_HELMET), t > 0))
      ) {
        ((i = 1 + (((t - 1) / 4) | 0)),
          (o = (t - 1) % 4),
          (this.icon1.low |=
            (i & model.LEN_HELMET_STYLE) <<
            model.OFFSET_HELMET_STYLE),
          (this.icon1.low |=
            (o & model.LEN_HELMET_COLOR) <<
            model.OFFSET_HELMET_COLOR));
        var n = i >> bits(model.LEN_HELMET_STYLE);
        this.icon1.high |=
          (n & model.LEN_HELMET_ADD) <<
          model.OFFSET_HELMET_ADD;
      }
      if (
        ((this.icon2.low &= ~(
          model.LEN_SHOULDER_STYLE <<
          model.OFFSET_SHOULDER_STYLE
        )),
        (this.icon2.low &= ~(
          model.LEN_SHOULDER_COLOR <<
          model.OFFSET_SHOULDER_COLOR
        )),
        (this.icon2.low &= ~(
          model.LEN_SHOULDER_ADD <<
          model.OFFSET_SHOULDER_ADD
        )),
        (this.icon2.high &= ~(
          model.LEN_SHOULDER_ADD_2 <<
          model.OFFSET_SHOULDER_ADD_2
        )),
        (e = this.bag.getItem(bagSlots.ARMOR_SHOULDER_POS)),
        null != e &&
          e.icon > 0 &&
          ((t = e.icon - model.START_SHOULDER), t > 0))
      ) {
        ((i = 1 + (((t - 1) / 8) | 0)),
          (o = (t - 1) % 8),
          (this.icon2.low |=
            (i & model.LEN_SHOULDER_STYLE) <<
            model.OFFSET_SHOULDER_STYLE),
          (this.icon2.low |=
            (o & model.LEN_SHOULDER_COLOR) <<
            model.OFFSET_SHOULDER_COLOR));
        var n = i >> bits(model.LEN_SHOULDER_STYLE);
        this.icon2.low |=
          (n & model.LEN_SHOULDER_ADD) <<
          model.OFFSET_SHOULDER_ADD;
        var r =
          i >>
          (bits(model.LEN_SHOULDER_STYLE) +
            bits(model.LEN_SHOULDER_ADD));
        this.icon2.high |=
          (r & model.LEN_SHOULDER_ADD) <<
          model.OFFSET_SHOULDER_ADD;
      }
      this.icon2.low &= ~(
        model.LEN_WEAPON_FLASH << model.OFFSET_WEAPON_FLASH
      );
      var l = 0;
      if (
        ((this.icon2.low &= ~(
          model.LEN_LWEAPON_STYLE <<
          model.OFFSET_LWEAPON_STYLE
        )),
        (this.icon2.low &= ~(
          model.LEN_LWEAPON_COLOR <<
          model.OFFSET_LWEAPON_COLOR
        )),
        (this.icon2.high &= ~(
          model.LEN_LWEAPON_ADD << model.OFFSET_LWEAPON_ADD
        )),
        (e = this.bag.getItem(bagSlots.WEAPON_LEFT_POS)),
        null != e &&
          e.icon > 0 &&
          ((t =
            e.icon > 3e4
              ? e.icon - model.START_WEAPON_ADD1
              : e.icon - model.START_WEAPON),
          t > 0))
      ) {
        (e.icon > 3e4 && (i += 500),
          (i = 1 + (((t - 1) / 4) | 0)),
          (o = (t - 1) % 4),
          (this.icon2.low |=
            (i & model.LEN_LWEAPON_STYLE) <<
            model.OFFSET_LWEAPON_STYLE),
          (this.icon2.low |=
            (o & model.LEN_LWEAPON_COLOR) <<
            model.OFFSET_LWEAPON_COLOR));
        var n = i >> bits(model.LEN_LWEAPON_STYLE);
        ((this.icon2.high |=
          (n & model.LEN_LWEAPON_ADD) <<
          model.OFFSET_LWEAPON_ADD),
          (l = e.getWeaponFlashType()));
      }
      if (
        ((this.icon2.low &= ~(
          model.LEN_RWEAPON_STYLE <<
          model.OFFSET_RWEAPON_STYLE
        )),
        (this.icon2.low &= ~(
          model.LEN_RWEAPON_COLOR <<
          model.OFFSET_RWEAPON_COLOR
        )),
        (this.icon2.high &= ~(
          model.LEN_RWEAPON_ADD << model.OFFSET_RWEAPON_ADD
        )),
        (e = this.bag.getItem(bagSlots.WEAPON_RIGHT_POS)),
        null != e &&
          e.icon > 0 &&
          ((t =
            e.icon > 3e4
              ? e.icon - model.START_WEAPON_ADD1
              : e.icon - model.START_WEAPON),
          t > 0))
      ) {
        (e.icon > 3e4 && (i += 500),
          (i = 1 + (((t - 1) / 4) | 0)),
          (o = (t - 1) % 4),
          (this.icon2.low |=
            (i & model.LEN_RWEAPON_STYLE) <<
            model.OFFSET_RWEAPON_STYLE),
          (this.icon2.low |=
            (o & model.LEN_RWEAPON_COLOR) <<
            model.OFFSET_RWEAPON_COLOR));
        var n = i >> bits(model.LEN_RWEAPON_STYLE);
        this.icon2.high |=
          (n & model.LEN_RWEAPON_ADD) <<
          model.OFFSET_RWEAPON_ADD;
        var u = e.getWeaponFlashType();
        u > 0 && u > l && (l = u);
      }
      if (
        (l > 0 &&
          (this.icon2.low |=
            (l & model.LEN_WEAPON_FLASH) <<
            model.OFFSET_WEAPON_FLASH),
        (this.icon3.low &= ~(
          model.LEN_BACK_STYLE << model.OFFSET_BACK_STYLE
        )),
        (this.icon3.low &= ~(
          model.LEN_BACK_COLOR << model.OFFSET_BACK_COLOR
        )),
        (this.icon3.low &= ~(
          model.LEN_BACK_ADD << model.OFFSET_BACK_ADD
        )),
        (this.icon3.high &= ~(
          model.LEN_BACK_ADD_2 << model.OFFSET_BACK_ADD_2
        )),
        (e = this.bag.getItem(bagSlots.ARMOR_BACK_POS)),
        null != e &&
          e.icon > 0 &&
          ((t = e.icon - model.START_BACK), t > 0))
      ) {
        ((i = 1 + (((t - 1) / 4) | 0)),
          (o = (t - 1) % 4),
          (this.icon3.low |=
            (i & model.LEN_BACK_STYLE) <<
            model.OFFSET_BACK_STYLE),
          (this.icon3.low |=
            (o & model.LEN_BACK_COLOR) <<
            model.OFFSET_BACK_COLOR));
        var p = i >> bits(model.LEN_BACK_STYLE);
        this.icon3.low |=
          (p & model.LEN_BACK_ADD) << model.OFFSET_BACK_ADD;
        var c =
          i >>
          (bits(model.LEN_BACK_STYLE) +
            model.LEN_BACK_ADD);
        this.icon3.high |=
          (c & model.LEN_BACK_ADD_2) <<
          model.OFFSET_BACK_ADD_2;
      }
      if (
        ((this.icon3.low &= ~(
          model.LEN_CLOTHES_STYLE <<
          model.OFFSET_CLOTHES_STYLE
        )),
        (this.icon3.low &= ~(
          model.LEN_CLOTHES_COLOR <<
          model.OFFSET_CLOTHES_COLOR
        )),
        (this.icon3.high &= ~(
          model.LEN_CLOTHES_ADD << model.OFFSET_CLOTHES_ADD
        )),
        (e = this.bag.getItem(bagSlots.ARMOR_CLOTHES_POS)),
        null != e &&
          e.icon > 0 &&
          ((t = e.icon - model.START_CLOTHES), t > 0))
      ) {
        ((i = 1 + (((t - 1) / 8) | 0)),
          (o = (t - 1) % 8),
          (this.icon3.low |=
            (i & model.LEN_CLOTHES_STYLE) <<
            model.OFFSET_CLOTHES_STYLE),
          (this.icon3.low |=
            (o & model.LEN_CLOTHES_COLOR) <<
            model.OFFSET_CLOTHES_COLOR));
        var n = i >> bits(model.LEN_CLOTHES_STYLE);
        this.icon3.high |=
          (n & model.LEN_CLOTHES_ADD) <<
          model.OFFSET_CLOTHES_ADD;
      }
      if (
        ((this.icon3.low &= ~(
          model.LEN_TROUSERS_STYLE <<
          model.OFFSET_TROUSERS_STYLE
        )),
        (this.icon3.low &= ~(
          model.LEN_TROUSERS_COLOR <<
          model.OFFSET_TROUSERS_COLOR
        )),
        (this.icon3.high &= ~(
          model.LEN_TROUSERS_ADD <<
          model.OFFSET_TROUSERS_ADD
        )),
        (e = this.bag.getItem(bagSlots.ARMOR_TROUSERS_POS)),
        null != e &&
          e.icon > 0 &&
          ((t = e.icon - model.START_TROUSERS), t > 0))
      ) {
        ((i = 1 + (((t - 1) / 8) | 0)),
          (o = (t - 1) % 8),
          (this.icon3.low |=
            (i & model.LEN_TROUSERS_STYLE) <<
            model.OFFSET_TROUSERS_STYLE),
          (this.icon3.low |=
            (o & model.LEN_TROUSERS_COLOR) <<
            model.OFFSET_TROUSERS_COLOR));
        var n = i >> bits(model.LEN_TROUSERS_STYLE);
        this.icon3.high |=
          (n & model.LEN_TROUSERS_ADD) <<
          model.OFFSET_TROUSERS_ADD;
      }
      if (
        ((this.icon3.low &= ~(
          model.LEN_TRANSPORT_STYLE <<
          model.OFFSET_TRANSPORT_STYLE
        )),
        (this.icon3.low &= ~(
          model.LEN_TRANSPORT_COLOR <<
          model.OFFSET_TRANSPORT_COLOR
        )),
        (this.icon3.low &= ~(
          model.LEN_TRANSPORT_ADD <<
          model.OFFSET_TRANSPORT_ADD
        )),
        (this.icon3.low &= ~(
          model.LEN_TRANSPORT_ADD_2 <<
          model.OFFSET_TRANSPORT_ADD_2
        )),
        (this.icon3.high &= ~(
          model.LEN_TRANSPORT_ADD_3 <<
          model.OFFSET_TRANSPORT_ADD_3
        )),
        (e = this.bag.getItem(bagSlots.ARMOR_TRANSPORT_POS)),
        e && e.illusionItemId)
      ) {
        var h = this.getIllusionItem(e.illusionItemId, e);
        h && (e = h);
      }
      if (null != e && e.icon > 0) {
        var f = !1;
        if (
          (1 == e.isTimeItem() && 1 == e.isExpired() && (f = !0),
          0 == f && ((t = e.icon - model.START_TRANSPORT), t > 0))
        ) {
          ((i = 1 + (((t - 1) / 4) | 0)),
            (o = (t - 1) % 4),
            (this.icon3.low |=
              (i & model.LEN_TRANSPORT_STYLE) <<
              model.OFFSET_TRANSPORT_STYLE),
            (this.icon3.low |=
              (o & model.LEN_TRANSPORT_COLOR) <<
              model.OFFSET_TRANSPORT_COLOR));
          var T = i >> bits(model.LEN_TRANSPORT_STYLE);
          this.icon3.low |=
            (T & model.LEN_TRANSPORT_ADD) <<
            model.OFFSET_TRANSPORT_ADD;
          var E =
            i >>
            (bits(model.LEN_TRANSPORT_STYLE) +
              model.LEN_TRANSPORT_ADD);
          this.icon3.low |=
            (E & model.LEN_TRANSPORT_ADD_2) <<
            model.OFFSET_TRANSPORT_ADD_2;
          var y =
            i >>
            (bits(model.LEN_TRANSPORT_STYLE) +
              model.LEN_TRANSPORT_ADD +
              model.LEN_TRANSPORT_ADD_2);
          this.icon3.high |=
            (y & model.LEN_TRANSPORT_ADD_3) <<
            model.OFFSET_TRANSPORT_ADD_3;
        }
      }
      this.updateIconByFashion();
    }
  }

  function itemAppearance(template, equipped, expiresAt, now) {
    return {
      icon: Number(template.icon) || 0,
      fashIcon1: icon(template.fashIcon1),
      fashIcon2: icon(template.fashIcon2),
      fashIcon3: icon(template.fashIcon3),
      isTimeItem: () => Number.isSafeInteger(expiresAt) && expiresAt > 0,
      isExpired: () => expiresAt <= now,
      getWeaponFlashType: () => [7, 10, 15, 19].filter(count => equipped.attachDone >= count).length,
    };
  }

  return (role, equipment, catalog, now) => {
    const worn = new Map();
    for (const item of equipment) {
      const instance = role.inventory?.find(row => row.slot === item.slotPos && row.itemId === item.id);
      const native = catalog.item(item.id);
      const saved = instance?.recordedDefinition;
      const source = saved?.id === item.id && saved.type === native.type ? { ...native, ...saved } : native;
      const appearance = itemAppearance(source, item, instance?.boxExpiresAt, now);
      if (instance?.illusionItemId && (native.type === 11 || native.type === 12)) {
        const target = catalog.item(instance.illusionItemId);
        if (target?.type === native.type) {
          appearance.illusionItemId = target.id;
          appearance.illusion = itemAppearance(target, item, instance.boxExpiresAt, now);
        }
      }
      worn.set(item.slotPos, appearance);
    }
    const actor = {
      icon1: icon(role.icon1), icon2: icon(role.icon2), icon3: icon(role.icon3),
      bag: { getItem: position => worn.get(position) },
      getIllusionItem: (_id, item) => item.illusion,
      updateIconByFashion: applyFashion,
    };
    composeIcons.call(actor);
    return { icon1: actor.icon1.toString(), icon2: actor.icon2.toString(), icon3: actor.icon3.toString() };
  };
}
