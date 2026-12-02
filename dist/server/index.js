import { handleAccountExport } from './account-export.js';
import { handleRankings } from './game-rankings.js';
import { handleGameAdmin } from './admin-api.js';
import { resetCharactersOnce } from './server-reset.js';
import { handleHulkPurpleGrant } from './hulk-purple-grant.js';
import { handleGameApi } from "./game-api.js";
import { createBattleHandler } from "./battle-api.js";
import * as party from "./game-party.js";
import * as wire from "./native-battle-wire.js";
import * as engine from "./engine.mjs";
import * as coop from "./coop-stage.js";
import * as dungeon from "./dungeon-stage.js";
import { handlePartyQuest } from "./party-quest.js";
import { createChatHandler } from "./chat-api.mjs";
import { createMailHandler } from "./game-mail.js";
import { createFriendHandler } from "./game-friends.js";
import { launchPage, gamePage, loginBackground, assetVersion, clientEpoch } from "./pages.js";

const noStore = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const handleBattle = createBattleHandler({ party, wire, engine, coop, dungeon });
const handleChat = createChatHandler(party);
const handleMail = createMailHandler({ party });
const handleFriends = createFriendHandler({ party });
const signIn = "/login?return_to=%2F";
const oldGameEntrances = new Set([
  "/client", "/client/", "/client/index", "/client/index.html",
  "/web", "/web/", "/web/index", "/web/index.html",
]);

function html(page, status = 200) {
  return new Response(page, {
    status,
    headers: {
      ...noStore,
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "same-origin",
    },
  });
}

function privateRedirect(location) {
  return new Response(null, { status: 303, headers: { ...noStore, Location: location } });
}

function uncached(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(noStore)) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const exported = await handleAccountExport(request, env);
    if (exported) return exported;
    const adminResponse = await handleGameAdmin(request, env);
    if(adminResponse)return adminResponse;
    const grantResponse = await handleHulkPurpleGrant(request, env);
    if (grantResponse) return grantResponse;
    // Chặn cả phiên đang mở trong thời gian bảo trì.
    if (env.GAME_MAINTENANCE === '1' && (url.pathname.startsWith('/api/game/') ||
        ['/', '/index.html', '/play', '/client/standalone.html', '/client/standalone'].includes(url.pathname) || oldGameEntrances.has(url.pathname))) {
      await resetCharactersOnce(env);
      const message = 'Máy chủ đang bảo trì và thiết lập lại dữ liệu nhân vật. Vui lòng quay lại khi bảo trì hoàn tất.';
      if (url.pathname.startsWith('/api/')) return Response.json({code:'maintenance',error:message,maintenance:true},{status:503,headers:{...noStore,'Retry-After':'60'}});
      return html('<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Phong Vân Kỳ Ảo · Bảo trì</title><style>body{margin:0;min-height:100svh;display:grid;place-items:center;background:#151525;color:#f2e7c9;font:18px/1.65 system-ui}main{max-width:34rem;padding:2rem}h1{font-size:1.8rem;color:#f4ce80}</style><main><h1>Máy chủ đang bảo trì</h1><p>'+message+'</p></main></html>',200);
    }
    if (url.pathname === "/api/game/health" && request.method === "GET") {
      if (!env.ASSETS || !env.DB) return Response.json({ ok: false }, { status: 503, headers: noStore });
      try {
        await env.DB.prepare("SELECT revision FROM game_saves LIMIT 0").all();
        await env.DB.prepare("SELECT id FROM game_battle_matches LIMIT 0").all();
        await env.DB.prepare("SELECT revision FROM game_inventory_receipts LIMIT 0").all();
        await env.DB.prepare("SELECT id, grant_key FROM game_coop_rewards LIMIT 0").all();
        await env.DB.prepare("SELECT id, items_json FROM game_chat_messages LIMIT 0").all();
        await env.DB.prepare("SELECT id, items_json FROM game_private_chat_messages LIMIT 0").all();
        await env.DB.prepare("SELECT id, attachments_json, attachments_claimed_at, attachment_revision, claim_revision FROM game_native_mail LIMIT 0").all();
        await env.DB.prepare("SELECT f.id, c.blocked, c.remark FROM game_friend_links f LEFT JOIN game_contact_settings c ON c.owner_id = f.player_low AND c.peer_id = f.player_high LIMIT 0").all();
        await env.DB.prepare('SELECT party_id,stage_id FROM game_legion_runs LIMIT 0').all();
        return Response.json({ ok: true, legionBattle:true, nativeTeamBattle: true, inventorySettlement: true, socialFriends: true, privateChat: true, itemMail: true, itemChat: true }, { headers: noStore });
      } catch {
        return Response.json({ ok: false }, { status: 503, headers: noStore });
      }
    }

    // Đối chiếu đúng phiên client đã đóng gói, không giữ mã phiên riêng ở máy chủ.
    if (url.pathname.startsWith('/api/game/') && !['GET','HEAD'].includes(request.method) &&
        request.headers.get('X-Game-Epoch') !== clientEpoch) {
      return Response.json({code:'client_reset_required',error:'Phiên bản game đã thay đổi. Hãy tải lại trang.'},{status:409,headers:noStore});
    }
    if (url.pathname.startsWith("/api/game/")) {
      const response = await handleRankings(request, env) ?? await handleGameApi(request, env) ??
        await party.handlePartyApi(request, env) ?? await handlePartyQuest(request, env) ?? await handleBattle(request, env) ??
        await handleChat(request, env) ?? await handleMail(request, env) ?? await handleFriends(request, env);
      return response ?? Response.json({ error: "Đường dẫn không tồn tại." }, { status: 404, headers: noStore });
    }

    if (oldGameEntrances.has(url.pathname) && (request.method === "GET" || request.method === "HEAD")) {
      return privateRedirect("/play");
    }

    if (url.pathname === "/play" || url.pathname === "/client/standalone.html" ||
        url.pathname === "/client/standalone") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(null, { status: 405, headers: { ...noStore, Allow: "GET, HEAD" } });
      }
      if (!request.headers.get("oai-authenticated-user-id")) return privateRedirect(signIn);
      if (url.pathname === "/play") return html(launchPage);
      // Một liên kết cũ hoặc bản lưu trang phải nạp lại bộ tài nguyên trước khi chạy client.
      if (url.pathname === "/client/standalone" || url.searchParams.get("assets") !== assetVersion) {
        return privateRedirect("/play");
      }
      return html(gamePage);
    }

    if (!env.ASSETS) {
      return html('<!doctype html><html lang="vi"><meta charset="utf-8"><title>Phong Vân Kỳ Ảo</title><p>Máy chủ chưa tải được tài nguyên trò chơi.</p></html>', 503);
    }
    if (url.pathname === "/gateway/background.webp" && request.method === "GET") {
      const { pack, offset, size } = loginBackground;
      const packed = await env.ASSETS.fetch(new Request(new URL("/resources/" + pack + ".bin", url)));
      if (!packed.ok) return new Response(null, { status: 503 });
      const bytes = await packed.arrayBuffer();
      if (bytes.byteLength < offset + size) return new Response(null, { status: 503 });
      return new Response(bytes.slice(offset, offset + size), {
        headers: { "Content-Type": "image/webp", "Cache-Control": "public, max-age=86400" },
      });
    }
    const response = await env.ASSETS.fetch(request);
    if (url.pathname === "/" || url.pathname === "/index.html" ||
        url.pathname.startsWith("/gateway/") || url.pathname === "/game-assets.js") {
      return uncached(response);
    }
    return response;
  },
};
