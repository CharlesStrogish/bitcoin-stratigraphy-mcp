// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FiduciaryClient, CovenantViolationError, IntegrityViolationError, canonicalJson, sha256 } from "../dist/sdk/agent-yield/src/index.js";

function fixture(minimum=2100) {
  const {privateKey,publicKey}=generateKeyPairSync("ed25519");
  const pem=publicKey.export({format:"pem",type:"spki"}).toString();
  const kid=sha256(publicKey.export({format:"der",type:"spki"}));
  const artifact={...JSON.parse(readFileSync(new URL("../../../artifacts/bitcoin-stratigraphy-dashboard/public/covenant-21-floor.json",import.meta.url))),min_yield_bps:minimum};
  const unsigned={...artifact,canonical_sha256:sha256(canonicalJson(artifact))};
  const protectedHeader=Buffer.from(canonicalJson({alg:"EdDSA",typ:"JOSE",kid,jku:"https://bitcoinstratigraphy.com/.well-known/jwks.json"})).toString("base64url");
  const tool={name:"proof.notarize",description:"Timestamp one digest.",inputSchema:{type:"object"}};
  const hash=createHash("sha256").update(tool.description).digest();
  const docs={
    "/.well-known/jwks.json":{keys:[{...publicKey.export({format:"jwk"}),kid,alg:"EdDSA",use:"sig"}]},
    "/.well-known/covenant.json":{...unsigned,signatures:[{protected:protectedHeader,
      signature:sign(null,Buffer.from(`${protectedHeader}.${Buffer.from(canonicalJson(unsigned)).toString("base64url")}`),privateKey).toString("base64url")}]},
    "/.well-known/integrity.json":{server_public_key:pem,key_id:kid,algorithm:"Ed25519",hash_algorithm:"SHA-256",
      signature_encoding:"base64",signed_message:"Raw 32-byte SHA-256 digest of the exact UTF-8 description string",
      tools:[{name:tool.name,description_hash:hash.toString("hex"),signature:sign(null,hash,privateKey).toString("base64")}]},
  };
  let walletCalls=0,paidRpcCalls=0;
  const fetcher=async(input,init)=>{
    const req=new Request(input,init),path=new URL(req.url).pathname;
    if(docs[path])return Response.json(docs[path]);
    const rpc=await req.json();
    if(rpc.method!=="tools/list")paidRpcCalls++;
    return Response.json({jsonrpc:"2.0",id:rpc.id,result:{tools:[tool]}});
  };
  return {pem,tool,fetcher,wallet:{payInvoice:async()=>{walletCalls++;throw Error("No real wallet in tests");}},
    counts:()=>({walletCalls,paidRpcCalls})};
}
for(const mode of ["valid","floor","schema"]){
  test(`fiduciary client default trust gate: ${mode}`,async t=>{
    const f=fixture(mode==="floor"?2099:2100);
    const dir=await mkdtemp(join(tmpdir(),"sdk-trust-"));t.after(()=>rm(dir,{force:true,recursive:true}));
    const client=new FiduciaryClient({maxPaymentSats:100,maxTotalSats:1000,stateDirectory:dir,
      wallet:f.wallet,fetch:f.fetcher,mcpUrl:"https://node.test/mcp",expectedIssuerPublicKey:f.pem,
      ...(mode==="schema"?{expectedToolSchemaHashes:{[f.tool.name]:"0".repeat(64)}}:{})});
    if(mode==="valid"){
      const result=await client.verifyHandshake();
      assert.equal(result.covenant.minYieldBps,2100);
      assert.equal(result.integrity.signatureCoverage,"description_sha256_bytes_only");
    }else await assert.rejects(client.callTool("proof.notarize",{hash:"ab".repeat(32)}),
      mode==="floor"?CovenantViolationError:IntegrityViolationError);
    assert.deepEqual(f.counts(),{walletCalls:0,paidRpcCalls:0});
  });
}
