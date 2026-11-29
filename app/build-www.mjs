// 웹 파일(저장소 루트) + 앱 전용 파일(app/src)을 합쳐서 app/www 를 만든다.
// 웹 버전(루트)은 건드리지 않는다.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const www = path.join(here, "www");
fs.rmSync(www, {recursive: true, force: true});
fs.mkdirSync(path.join(www, "icons"), {recursive: true});

for(const f of ["style.css", "app.js"]) fs.copyFileSync(path.join(root, f), path.join(www, f));
for(const f of fs.readdirSync(path.join(root, "icons"))) fs.copyFileSync(path.join(root, "icons", f), path.join(www, "icons", f));
for(const f of ["app-native.js", "app-lock.js", "app.css"]) fs.copyFileSync(path.join(here, "src", f), path.join(www, f));
fs.copyFileSync(path.join(here, "node_modules/@supabase/supabase-js/dist/umd/supabase.js"), path.join(www, "supabase.js"));

let html = fs.readFileSync(path.join(root, "index.html"), "utf8");
html = html
  .replace(/<link rel="manifest"[^>]*>\n?/, "")
  .replace('<link rel="stylesheet" href="style.css">', '<link rel="stylesheet" href="style.css">\n<link rel="stylesheet" href="app.css">')
  .replace('<script src="app.js"></script>',
    '<script>window.TT_APP = true;</script>\n<script src="supabase.js"></script>\n<script src="app.js"></script>\n<script src="app-native.js"></script>\n<script src="app-lock.js"></script>');
if(!html.includes("app-native.js")) throw new Error("index.html 구조가 바뀌어서 앱 스크립트를 못 넣었어");
fs.writeFileSync(path.join(www, "index.html"), html);
console.log("app/www 준비 완료");
