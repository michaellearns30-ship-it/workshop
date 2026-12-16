/* Buffy Drawer notes helper. Lets any app page send a note to Mike's Drawer.

   Put this on any app page:
     <script src="https://michaellearns30-ship-it.github.io/workshop/buffy-notes.js"></script>

   Then send a note now:
     BuffyNotes.add("Ember Map", "fence clips the house");

   Or make a link that opens the Drawer with the note ready to send:
     link.href = BuffyNotes.link("Ember Map", "fence clips the house");

   Notes live in the Supabase row id "app-notes" of public.workshop_ledger.
   Each note is: { id, app, text, time, status: "open" | "fixed" }.
   This uses the publishable key only. Never put the secret key in a page.
*/
(function () {
  "use strict";

  var SUPABASE_URL = "https://tlkvwteyhlplrnszjhqv.supabase.co";
  var SUPABASE_KEY = "sb_publishable_rqTZkbcMU_wDP2Gx3bAlGA_93DZvSr8";
  var ROW_ID = "app-notes";
  var TABLE_URL = SUPABASE_URL + "/rest/v1/workshop_ledger";
  var ROW_URL = TABLE_URL + "?id=eq." + ROW_ID;
  var DRAWER_URL = "https://michaellearns30-ship-it.github.io/workshop/drawer.html";

  function headers(extra) {
    return Object.assign({
      apikey: SUPABASE_KEY,
      Authorization: "Bearer " + SUPABASE_KEY
    }, extra || {});
  }

  function readNotes(data) {
    var raw = Array.isArray(data) ? data : data && Array.isArray(data.notes) ? data.notes : [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i];
      if (!item || typeof item !== "object") continue;
      var text = String(item.text != null ? item.text : item.note != null ? item.note : item.body != null ? item.body : "").trim();
      if (!text) continue;
      var app = String(item.app != null ? item.app : item.appName != null ? item.appName : item.name != null ? item.name : "Unknown app").trim() || "Unknown app";
      var rawTime = item.time != null ? item.time : item.createdAt != null ? item.createdAt : "";
      var ms = rawTime ? Date.parse(rawTime) : NaN;
      var time = isNaN(ms) ? "" : new Date(ms).toISOString();
      var status = item.status === "fixed" ? "fixed" : "open";
      var note = {
        id: String(item.id != null ? item.id : "").trim() || "legacy_" + Date.now().toString(36),
        app: app,
        text: text,
        time: time,
        status: status
      };
      if (item.fixedAt) note.fixedAt = String(item.fixedAt);
      out.push(note);
    }
    return out;
  }

  async function fetchRow() {
    var res = await fetch(ROW_URL + "&select=version,data", {
      headers: headers({ "Cache-Control": "no-cache" }),
      cache: "no-store"
    });
    if (!res.ok) throw new Error("BuffyNotes could not read notes (" + res.status + ")");
    var rows = await res.json();
    if (!Array.isArray(rows)) throw new Error("BuffyNotes got bad row data");
    if (!rows.length) return null;
    var r = rows[0] || {};
    var v = Number(r.version);
    return { version: v > 0 ? v : 1, notes: readNotes(r.data) };
  }

  async function createRow() {
    var now = new Date().toISOString();
    var res = await fetch(TABLE_URL, {
      method: "POST",
      headers: headers({ "Content-Type": "application/json", Prefer: "return=representation" }),
      body: JSON.stringify({ id: ROW_ID, version: 1, data: { notes: [], updatedAt: now }, updated_at: now })
    });
    if (res.status === 409) {
      var existing = await fetchRow();
      if (existing) return existing;
    }
    if (!res.ok) throw new Error("BuffyNotes could not make the notes row (" + res.status + ")");
    var rows = await res.json().catch(function () { return []; });
    if (!Array.isArray(rows) || !rows.length) throw new Error("BuffyNotes got an empty row back");
    var r = rows[0] || {};
    var v = Number(r.version);
    return { version: v > 0 ? v : 1, notes: readNotes(r.data) };
  }

  async function add(app, text) {
    app = String(app == null ? "" : app).trim().slice(0, 80) || "Unknown app";
    text = String(text == null ? "" : text).trim().slice(0, 1000);
    if (!text) throw new Error("BuffyNotes.add needs note text.");
    var note = {
      id: "n_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      app: app,
      text: text,
      time: new Date().toISOString(),
      status: "open"
    };
    for (var attempt = 0; attempt < 4; attempt++) {
      var row = (await fetchRow()) || (await createRow());
      var notes = row.notes.slice();
      var has = false;
      for (var i = 0; i < notes.length; i++) if (notes[i].id === note.id) has = true;
      if (!has) notes.push(note);
      var now = new Date().toISOString();
      var res = await fetch(ROW_URL + "&version=eq." + row.version, {
        method: "PATCH",
        headers: headers({ "Content-Type": "application/json", Prefer: "return=representation" }),
        body: JSON.stringify({
          version: row.version + 1,
          data: { notes: notes, updatedAt: now },
          updated_at: now
        })
      });
      if (!res.ok) throw new Error("BuffyNotes could not save (" + res.status + ")");
      var rows = await res.json().catch(function () { return []; });
      if (Array.isArray(rows) && rows.length) return note;
    }
    throw new Error("BuffyNotes could not save: another save got there first. Try again.");
  }

  function link(app, text) {
    return DRAWER_URL +
      "?app=" + encodeURIComponent(String(app == null ? "" : app)) +
      "&note=" + encodeURIComponent(String(text == null ? "" : text));
  }

  window.BuffyNotes = { add: add, link: link, url: DRAWER_URL };
})();
