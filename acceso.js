'use strict';

const setupToken = /^#([a-f0-9]{64})$/.exec(location.hash)?.[1];
history.replaceState(null,'',location.pathname);
const setupForm = document.getElementById('setupForm');
const setupStatus = document.getElementById('setupStatus');
const setupPanel = document.getElementById('setupPanel');
if (setupToken) setupForm.hidden = false;
else setupStatus.textContent = 'Abre el enlace de activación privado que recibiste.';

setupForm.addEventListener('submit',async event => {
  event.preventDefault();
  const password = document.getElementById('setupPassword').value;
  if (password !== document.getElementById('setupRepeat').value) {
    setupStatus.textContent = 'Las contraseñas deben coincidir.';
    return;
  }
  const button = setupForm.querySelector('button');
  button.disabled = true;
  try {
    const response = await fetch('/api/acceso',{
      method:'POST',headers:{ 'Content-Type':'application/json' },body:JSON.stringify({ token:setupToken,password })
    });
    if (response.status === 410) {
      setupStatus.textContent = 'El enlace ya se usó o venció.';
      return;
    }
    if (!response.ok) throw Error('No se pudo activar tu acceso. Inténtalo nuevamente.');
    setupForm.reset();
    setupForm.hidden = true;
    setupStatus.textContent = 'Acceso activado. Ingresa con admin y la contraseña que elegiste.';
    setupPanel.hidden = false;
    setupPanel.focus();
  } catch (error) { setupStatus.textContent = error.message; }
  finally { button.disabled = false; }
});
