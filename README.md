# أدوات مفتوحة — Open Tools Finder

بحث عربي (RTL) في أعلى الأدوات مفتوحة المصدر على GitHub، بيشتغل بالكامل جوه المتصفح.

- الموقع: https://mouhmmed-elbaz.github.io/opentools/
- البيانات: GitHub Search API، بتتحدّث كل يوم عن طريق GitHub Actions (`.github/workflows/update-data.yml`).
- ١٢ قسم، بحث فوري بدون سيرفر، تطبيع للعربي، فلتر أقسام، ترتيب بالنجوم أو بالأحدث، بدون تسجيل ولا تتبع.

## الملفات

- `index.html` — الصفحة الرئيسية (البحث).
- `about.html` — عن الموقع وطريقة البحث.
- `assets/app.js` — محرك البحث في المتصفح.
- `assets/style.css` — التنسيق (فاتح/غامق تلقائي).
- `data/search.json` — فهرس خفيف: الاسم، النجوم، القسم، الكلمات المفتاحية (+ قاموس المطابقة).
- `data/details.json` — الوصف وتاريخ آخر تحديث واللغة والكلمات المفتاحية، بيتحمّل بعد أول رسم.
- `scripts/build-data.mjs` — بيبني ملفات البيانات من GitHub API.
- `scripts/lexicon.mjs` — قاموس المفاهيم عربي/إنجليزي.
- `scripts/curated-ar.mjs` — أوصاف عربية مكتوبة لكبار الأدوات.

## تشغيل محلي

```bash
node scripts/build-data.mjs      # محتاج GITHUB_TOKEN عشان حدود الـ API
python3 -m http.server 8080      # وبعدها افتح http://localhost:8080
```
