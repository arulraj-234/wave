import api from '../api';

/**
 * Send any type of user-submitted data (files, images, audio, video, documents, JSON, or text)
 * to the Wave backend (/api/data).
 */
export const submitUserData = async ({
  file = null,
  files = null,
  json = null,
  text = null,
  category = 'general',
  title = '',
  dataType = null
} = {}) => {
  let userId = null;
  try {
    const u = JSON.parse(localStorage.getItem('user') || '{}');
    userId = u?.user_id || u?.id || null;
  } catch {
    userId = null;
  }

  const fileList = files ? Array.from(files) : (file ? [file] : []);

  if (fileList.length > 0) {
    const formData = new FormData();
    if (userId) formData.append('user_id', String(userId));
    formData.append('category', category);
    if (title) formData.append('title', title);
    if (text) formData.append('text_content', text);
    if (json !== null && json !== undefined) {
      formData.append('json_payload', typeof json === 'string' ? json : JSON.stringify(json));
    }
    if (dataType) formData.append('data_type', dataType);
    fileList.forEach(f => formData.append('files', f));

    const res = await api.post('/api/data', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    return res.data;
  }

  const res = await api.post('/api/data', {
    user_id: userId,
    category,
    title: title || undefined,
    data_type: dataType || undefined,
    text_content: text || undefined,
    payload: json !== null && json !== undefined ? json : undefined
  });
  return res.data;
};
