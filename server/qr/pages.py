"""The demonstration till: a web page a shop would run on its own tablet.

It asks for the price, and shows a code that carries that price, once. In a real deployment the
page would sit behind the shop's own sign-in; here the till keys are printed into it, which is
why it is only served while DEMO_TILL is on.
"""
import json

from django.conf import settings
from django.http import Http404, HttpResponse
from django.utils.html import escape

from payments.models import Merchant
from qr.services import till_key

PAGE = r"""<!doctype html><html lang=fr><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>CreDo – caisse de démonstration</title>
<style>
:root{color-scheme:light}body{font-family:system-ui,sans-serif;background:#F6F8FA;color:#0B2A4A;margin:0;padding:24px}
main{max-width:460px;margin:auto}h1{font-size:22px;margin:0 0 4px}p.sub{margin:0 0 18px;color:#52657A;font-size:14px}
.card{background:#fff;border-radius:20px;padding:20px;box-shadow:0 1px 3px #0b2a4a22}
label{display:block;font-weight:600;font-size:13px;margin:12px 0 6px}
select,input,button{font:inherit;width:100%;box-sizing:border-box;border-radius:12px;border:1.5px solid #CBD5E1;padding:12px}
button{background:#0B2A4A;color:#fff;border:0;font-weight:700;margin-top:16px;cursor:pointer}
button:disabled{opacity:.5}#qr svg{width:260px;height:260px;display:block;margin:12px auto}
#price{font-size:34px;font-weight:800;text-align:center}.state{text-align:center;font-weight:700;padding:10px;border-radius:12px;margin-top:8px}
.waiting{background:#EAF2FF}.scanned{background:#FFF4D6}.paid{background:#DDF7E5;color:#126B34}.expired{background:#FDE3E1;color:#9B1C1C}
.demo{margin-top:16px;font-size:12px;color:#52657A;text-align:center}
</style>
<main><h1>Caisse CreDo</h1><p class=sub>Saisissez l'addition : le client n'a rien à taper. Chaque code ne sert qu'une fois.</p>
<div class=card id=form>
<label for=shop>Commerce</label><select id=shop>__OPTIONS__</select>
<label for=amount>Montant (DT)</label><input id=amount inputmode=decimal placeholder="4,500" autocomplete=off>
<label for=note>Article (facultatif)</label><input id=note maxlength=140 placeholder="Café + croissant">
<button id=go>Afficher le code de paiement</button><p id=err style="color:#9B1C1C;font-size:13px"></p></div>
<div class=card id=result hidden><div id=price></div><div id=qr></div><div id=state class="state waiting">En attente du client…</div>
<button id=again>Nouvelle addition</button></div>
<p class=demo>Démonstration : aucun argent réel. Un code expire après <b>5 minutes</b>, ou dès qu'il est scanné puis payé ou laissé de côté plus de 3 minutes.</p></main>
<script>
const KEYS = __KEYS__;
const $ = (id) => document.getElementById(id);
let timer = null;
const TEXT = {waiting: "En attente du client…", scanned: "Scanné : le client confirme…", paid: "Payé ✓", expired: "Code expiré : refaites l'addition."};
function millimes(text) {
  const m = /^\s*(\d{1,4})(?:[.,](\d{1,3}))?\s*$/.exec(text);
  return m ? Number(m[1]) * 1000 + Number((m[2] || "").padEnd(3, "0") || 0) : null;
}
async function call(path, options = {}) {
  const r = await fetch("/api/v1/till/charges" + path, {...options, headers: {"Content-Type": "application/json", "X-Till-Key": KEYS[$("shop").value]}});
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ? data.error.message : "Erreur");
  return data;
}
$("go").onclick = async () => {
  $("err").textContent = "";
  const amount = millimes($("amount").value);
  if (!amount) return void ($("err").textContent = "Saisissez un montant valide, ex. 4,500");
  try {
    const c = await call("", {method: "POST", body: JSON.stringify({amount_millimes: amount, note: $("note").value})});
    $("form").hidden = true; $("result").hidden = false;
    $("price").textContent = (c.amount_millimes / 1000).toFixed(3).replace(".", ",") + " DT";
    $("qr").innerHTML = c.svg;
    clearInterval(timer);
    const poll = async () => {
      try {
        const s = await call("/" + c.charge_id);
        $("state").className = "state " + s.state; $("state").textContent = TEXT[s.state];
        if (s.state === "paid" || s.state === "expired") clearInterval(timer);
      } catch (e) { /* keep showing the last state */ }
    };
    timer = setInterval(poll, 1500);
  } catch (e) { $("err").textContent = e.message; }
};
$("again").onclick = () => { clearInterval(timer); $("result").hidden = true; $("form").hidden = false; $("amount").value = ""; $("note").value = ""; };
</script></html>"""


def demo_till(request):
    if not settings.DEMO_TILL:
        raise Http404()
    shops = list(Merchant.objects.order_by("name"))
    options = "".join(f'<option value="{m.pk}">{escape(m.name)}</option>' for m in shops)
    keys = json.dumps({str(m.pk): till_key(m) for m in shops})
    html = PAGE.replace("__OPTIONS__", options or "<option>Lancez manage.py seed_demo</option>")
    response = HttpResponse(html.replace("__KEYS__", keys.replace("<", "\u003c")))
    response["Content-Security-Policy"] = "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:"
    response["Cache-Control"] = "no-store"
    return response
