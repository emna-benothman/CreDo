"""Printable demo shop codes. They are public by nature, like a sticker on a till."""
import io

import qrcode
import qrcode.image.svg
from django.http import HttpResponse
from django.utils.html import escape

from payments.models import Merchant
from qr.services import merchant_text


def demo_merchants(request):
    cards = []
    for merchant in Merchant.objects.order_by("name"):
        buffer = io.BytesIO()
        text = merchant_text(merchant)
        qrcode.make(text, image_factory=qrcode.image.svg.SvgPathImage, box_size=12, border=2).save(buffer)
        svg = buffer.getvalue().decode().split("?>", 1)[-1]
        cards.append(f"<section><h2>{escape(merchant.name)}</h2>{svg}<code>{escape(text)}</code></section>")
    html = ("<!doctype html><meta charset=utf-8><title>CreDo – commerçants de démonstration</title>"
            "<style>body{font-family:system-ui;background:#F6F8FA;color:#0B2A4A;margin:24px}"
            "main{display:flex;flex-wrap:wrap;gap:20px}section{background:#fff;border-radius:20px;padding:18px;"
            "text-align:center;width:300px}svg{width:260px;height:260px}code{display:block;font-size:10px;"
            "word-break:break-all}</style><h1>Démonstration – aucun argent réel</h1>"
            f"<main>{''.join(cards) or '<p>Lancez manage.py seed_demo.</p>'}</main>")
    return HttpResponse(html)
