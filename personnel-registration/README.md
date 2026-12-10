# د نوی افسر ثبت - لومړنۍ برخه

دا په `personnel-registration/` کې یوه کارېدونکې، بې-انټرنېټې PWA برخه ده.

## کارونه

- پښتو RTL ښکارېدنه
- موبایل او ډیسټاپ متناسب ډیزاین
- کامپیوټر حافظه کې ذخیر�� (`localStorage`)
- د ۱۲ فایلونو لنډیز او نوي اسنادو اضافه کول
- راپور/Backup د JSON پیښو په ډول
- Offline cache او همغږۍ له لارې
- حساس ډاټا کې restricted access لارښود

## اجرا

د `personnel-registration` فولډر یې له HTTP سېرور څخه وړاندې کړئ، یا GitHub Pages باندې ځای ورکړئ.

```bash
cd personnel-registration
python -m http.server 8080
```

کومه موبایل یا کمپیوټر په `http://<server-ip>:8080` باندې خلاص کړي.

## همغږي سرور

د Browser console کې همغږي endpoint تنظیم کړئ:

```javascript
localStorage.setItem('nazratkhana_sync_endpoint', 'https://YOUR-SERVER/api/personnel')
```

دفعه‌ا انټرنېټ نشتوالی کې ثبتونه له سینک کتار په `nazratkhana_sync_queue_v1` کې پاتې کېږي.

> یو امن سرور API وروسته اضافه کېږي؛ فعلاً ټول شخصي معلومات سره ۾ browser کې پاتې کېږي.
