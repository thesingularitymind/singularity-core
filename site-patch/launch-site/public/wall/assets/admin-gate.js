/* Placeholder passcode gate for the local moderation demo.
   NOT SECURITY: the passcode is in this file, and the queue data is in this browser's localStorage.
   Real admin authentication (server-side) is required before launch. */
(function () {
  var PLACEHOLDER_PASSCODE = 'singularity-demo';
  var KEY = 'singularity.wall.admin.unlocked';
  var gate = document.getElementById('gate'), main = document.getElementById('adminMain');
  var form = document.getElementById('gateForm'), input = document.getElementById('gateInput'), msg = document.getElementById('gateMsg');
  function unlocked() { try { return sessionStorage.getItem(KEY) === '1'; } catch (e) { return false; } }
  function show(ok) { gate.hidden = ok; main.hidden = !ok; if (!ok) setTimeout(function () { input.focus(); }, 50); }
  show(unlocked());
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (input.value === PLACEHOLDER_PASSCODE) {
      try { sessionStorage.setItem(KEY, '1'); } catch (e2) {}
      msg.textContent = ''; show(true);
    } else {
      msg.textContent = 'Wrong passcode.'; msg.className = 'formmsg err';
    }
  });
})();
