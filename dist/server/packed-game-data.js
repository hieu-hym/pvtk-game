const assetOrigin = 'https://assets.invalid';
const catalogs = new WeakMap();

function request(path) {
  return new Request(new URL(path, assetOrigin));
}

async function readJson(stream, compressed) {
  return new Response(compressed ? stream.pipeThrough(new DecompressionStream('gzip')) : stream).json();
}

async function loadManifest(binding) {
  const response = await binding.fetch(request('/resources.gz'));
  if (!response.ok || !response.body) throw new Error('Thiếu danh mục tài nguyên game.');
  return readJson(response.body, true);
}

async function openData(binding, manifest, path) {
  const entry = (await manifest)[path];
  if (!Array.isArray(entry)) throw new Error(`Thiếu tài nguyên ${path}.`);
  const [pack, offset, size, codec] = entry;
  if (!/^[0-9a-f]{24}$/.test(pack) || !Number.isSafeInteger(offset) || !Number.isSafeInteger(size) ||
      offset < 0 || size <= 0 || (codec !== 0 && codec !== 1)) {
    throw new Error(`Danh mục tài nguyên ${path} không hợp lệ.`);
  }
  const response = await binding.fetch(request(`/resources/${pack}.bin`));
  if (!response.ok) throw new Error(`Thiếu gói tài nguyên ${path}.`);
  const bytes = await response.arrayBuffer();
  if (size > bytes.byteLength - offset) throw new Error(`Gói tài nguyên ${path} không đầy đủ.`);
  const stream = new Blob([bytes.slice(offset, offset + size)]).stream();
  return codec === 1 ? stream.pipeThrough(new DecompressionStream('gzip')) : stream;
}

function cache(env) {
  const binding = env?.ASSETS ?? env;
  if (!binding || typeof binding.fetch !== 'function') throw new Error('Chưa gắn tài nguyên game.');
  if (!catalogs.has(binding)) {
    const manifest = loadManifest(binding).catch(error => {
      catalogs.delete(binding);
      throw error;
    });
    catalogs.set(binding, { manifest, files: new Map() });
  }
  return { binding, ...catalogs.get(binding) };
}

// Đọc đúng mục trong gói đã xuất bản, dùng chung danh mục giữa các chế độ.
export function openPackedGameAsset(env, path) {
  const { binding, manifest } = cache(env);
  return openData(binding, manifest, path);
}

export function readPackedGameJson(env, path) {
  const { binding, manifest, files } = cache(env);
  if (!files.has(path)) {
    files.set(path, openData(binding, manifest, path).then(stream => readJson(stream, false)).catch(error => {
      files.delete(path);
      throw error;
    }));
  }
  return files.get(path);
}
