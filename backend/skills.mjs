import { request } from './client-api.mjs';
import { personalPanel } from './personal-dashboard.mjs';

try {
  const {token,sessionId:owner}=await request('/bootstrap');
  await personalPanel((url,data)=>request(url,{token,owner,data}),true).refresh();
} catch(error) {
  document.getElementById('skill-state').textContent=error.message;
}
