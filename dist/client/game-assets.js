// Danh mục tài nguyên 7885ec069d2b. v2
// Đọc tài nguyên của APK theo đường dẫn gốc, chỉ tải gói khi game cần.
let manifest;
const reading = new Map();
const memory = new Map();
const MAX_PACKS = 16;
const MAX_PACK_BYTES = 16 * 1024 * 1024;
let cachedBytes = 0;

function loadIndex() {
  if (!manifest) {
    manifest = fetch('/resources.gz?v=online-f56dcddacad7', {cache:'no-cache'}).then(response => {
      if (!response.ok) throw Error('Không đọc được danh mục tài nguyên');
      return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
    }).catch(error => { manifest = undefined; throw error; });
  }
  return manifest;
}

// Giữ các gói vừa dùng. Giới hạn cả dung lượng để giảm áp lực bộ nhớ trên điện thoại.
function storePack(name, blob) {
  if (blob.size > MAX_PACK_BYTES) return;
  while (memory.size >= MAX_PACKS || cachedBytes + blob.size > MAX_PACK_BYTES) {
    const oldest = memory.keys().next().value;
    cachedBytes -= memory.get(oldest).size;
    memory.delete(oldest);
  }
  memory.set(name, blob);
  cachedBytes += blob.size;
}

async function readPack(name) {
  const cached = memory.get(name);
  if (cached) {
    memory.delete(name);
    memory.set(name, cached);
    return cached;
  }
  if (!reading.has(name)) {
    reading.set(name, fetch('/resources/'+name+'.bin',{cache:'force-cache'}).then(async response => {
      if (!response.ok) throw Error('Không tải được gói '+name);
      const blob = await response.blob();
      storePack(name, blob);
      return blob;
    }).finally(() => reading.delete(name)));
  }
  return reading.get(name);
}
const types={json:'application/json',js:'text/javascript',png:'image/png',gif:'image/gif',svg:'image/svg+xml',webp:'image/webp',jpg:'image/jpeg',mp3:'audio/mpeg',html:'text/html',css:'text/css'};
async function asset(request, path, retry=true) {
  const currentIndex = loadIndex();
  const entry = (await currentIndex)[path];
  if (!Array.isArray(entry)) return fetch(request);
  const [name, offset, length, zipped] = entry;
  let pack;
  try { pack = await readPack(name); }
  catch (error) {
    if (!retry) throw error;
    if (manifest === currentIndex) manifest = undefined;
    return asset(request, path, false);
  }
  if (offset+length > pack.size) throw Error('Gói tài nguyên chưa đầy đủ');
  const type = zipped===2 ? 'image/webp' : types[path.split('.').pop()] || 'application/octet-stream';
  const headers = {'Content-Type':type};
  const range = !zipped && /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') || '');
  if (range) {
    const start=Number(range[1]), end=range[2]?Math.min(Number(range[2]),length-1):length-1;
    if(start>end) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+length}});
    headers['Content-Range']='bytes '+start+'-'+end+'/'+length;
    return new Response(pack.slice(offset+start,offset+end+1),{status:206,headers});
  }
  // Một phần của Blob dùng lại dữ liệu gói, không sao chép từng ảnh hay tệp.
  const blob = pack.slice(offset,offset+length);
  // Trả tệp đã giải nén hoàn chỉnh cho WebKit khi nạp script và đọc dữ liệu.
  if (zipped === 1) {
    const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
    const bytes = await new Response(stream).arrayBuffer();
    return new Response(bytes, {headers});
  }
  return new Response(blob, {headers});
}
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || event.request.method !== 'GET' || !/^\/(client|web|analysis|data)\//.test(url.pathname)) return;
  event.respondWith(asset(event.request, decodeURIComponent(url.pathname)));
});
// verified-assets-2
// vietnamese-hd-1


// online-f56dcddacad7
