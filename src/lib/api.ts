import { auth } from './firebase';

async function getToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  return user.getIdToken();
}

export async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown } = {}
): Promise<T> {
  const token = await getToken();
  const res = await fetch(path, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    let errMsg = `Lỗi hệ thống (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) {
        errMsg = data.conflicts?.length
          ? `${data.error}\n• ${data.conflicts.join('\n• ')}`
          : data.error;
      }
    } catch {
      // Ignore parse error
    }
    throw new Error(errMsg);
  }

  return res.json() as Promise<T>;
}

export async function apiDownloadFile(path: string, fallbackFilename: string): Promise<void> {
  const token = await getToken();
  const res = await fetch(path, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    let msg = 'Không thể tải xuống tệp.';
    try {
      const d = await res.json();
      if (d?.error) msg = d.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const disp = res.headers.get('Content-Disposition') || '';
  const match = disp.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : fallbackFilename;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
