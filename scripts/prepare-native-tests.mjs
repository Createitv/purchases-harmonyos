import ts from 'typescript';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
await mkdir('dist/native', { recursive: true });
await mkdir('dist/testing', { recursive: true });
for (const name of ['HuaweiStore', 'BridgeBackend']) {
    const source = await readFile(`purchases/src/main/ets/${name}.ets`, 'utf8');
    let output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    output = output.replaceAll("'./core/Types'", "'../core/Types.js'")
        .replaceAll("'@kit.IAPKit'", "'../testing/iap.js'")
        .replaceAll("'@kit.NetworkKit'", "'../testing/network.js'");
    await writeFile(`dist/native/${name}.js`, output);
}
await writeFile('dist/testing/iap.js', `export const iap = new Proxy({ProductType:{NONCONSUMABLE:1,AUTORENEWABLE:2},PurchaseQueryType:{ALL:0},WindowScreenMode:{FULLSCREEN:0}}, {get(target,key){return key in target?target[key]:(...args)=>globalThis.harmonyIAP[key](...args)}});`);
await writeFile('dist/testing/network.js', `export const http = { RequestMethod:{GET:'GET',POST:'POST'}, HttpDataType:{STRING:0}, createHttp(){return globalThis.harmonyHTTP.createHttp()}};`);
