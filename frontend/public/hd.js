async function hdAPI(path, body) {
  const response = await fetch('/api/hd/' + path, {
    cache:'no-store',
    ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

async function readPhoto(file) {
  if (!file?.type.startsWith('image/') || file.size > 20*1024*1024) throw new Error('image');
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    if (!img.naturalWidth || img.naturalWidth*img.naturalHeight > 64000000) throw new Error('size');
    return img;
  } finally { URL.revokeObjectURL(img.src); }
}

async function jpeg(file,limit) {
  const img = await readPhoto(file);
  const scale = Math.min(1,limit/Math.max(img.width,img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.round(img.width*scale));
  canvas.height = Math.max(1,Math.round(img.height*scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(img,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/jpeg',.9);
}
