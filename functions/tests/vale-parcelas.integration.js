"use strict";

// Parcelamento do vale contra as regras reais do Firestore (emulador), com o mesmo código da tela.
// Rodar: npm run test:parcelas
const assert = require("node:assert/strict");
const {initializeApp: initializeAdminApp} = require("firebase-admin/app");
const {getAuth: getAdminAuth} = require("firebase-admin/auth");
const {getFirestore: getAdminFirestore} = require("firebase-admin/firestore");
const {deleteApp, initializeApp} = require("firebase/app");
const {connectAuthEmulator, getAuth, signInWithEmailAndPassword} = require("firebase/auth");
const fs = require("firebase/firestore");
const ValeParcelas = require("../../vale-parcelas.js");
const ValeStatus = require("../../vale-status.js");

const PROJECT_ID = "demo-painelrh";
const DATABASE_ID = "sera";
const PASSWORD = "TesteSeguro123!";
const sdk = {
  doc: fs.doc, collection: fs.collection, query: fs.query, where: fs.where,
  runTransaction: fs.runTransaction, getDocsFromServer: fs.getDocsFromServer, deleteField: fs.deleteField,
};

async function clientFor(email) {
  const app = initializeApp({projectId: PROJECT_ID, apiKey: "demo-key"}, `${email}-${Date.now()}`);
  const auth = getAuth(app);
  const db = fs.getFirestore(app, DATABASE_ID);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", {disableWarnings: true});
  fs.connectFirestoreEmulator(db, "127.0.0.1", 8080);
  await signInWithEmailAndPassword(auth, email, PASSWORD);
  return {app, auth, db};
}

async function run() {
  initializeAdminApp({projectId: PROJECT_ID});
  const adminAuth = getAdminAuth();
  const adminDb = getAdminFirestore(DATABASE_ID);
  const perms = (o = {}) => ({func: false, pres: false, fin: false, moto: false, boletos: false, ...o});
  for (const [uid, email, p] of [["uid-fin", "fin@painelrh.invalid", perms({fin: true})], ["uid-pres", "pres@painelrh.invalid", perms({pres: true})]]) {
    await adminAuth.createUser({uid, email, password: PASSWORD});
    await adminDb.collection("rh_users").doc(uid).set({uid, user: uid, isAdmin: false, active: true, perms: p});
  }
  // O vale como a Loja Nuvens lança (src/rh.js do nuvens-loja).
  const ID = 1765200000000;
  await adminDb.collection("rh_pagamentos").doc(String(ID)).set({
    id: ID, idFunc: "111", nomeFunc: "Alejandro", tipo: "Vale", valor: 200, data: "2026-12-08",
    desc: "Loja Nuvens, venda #12: 2x Perfume", status: "PENDENTE", origem: "Loja Nuvens",
  });
  const todos = async () => (await adminDb.collection("rh_pagamentos").get()).docs.map((d) => d.data())
      .sort((a, b) => (a.parcela || 0) - (b.parcela || 0));

  const fin = await clientFor("fin@painelrh.invalid");
  const pres = await clientFor("pres@painelrh.invalid");
  try {
    // Sem permissão financeira: não parcela.
    await assert.rejects(ValeParcelas.parcelarNoFirestore(sdk, pres.db, ID, 3), /permission/i);
    assert.equal((await todos()).length, 1);

    // Parcela em 3x.
    const parcelas = await ValeParcelas.parcelarNoFirestore(sdk, fin.db, ID, 3, 1765300000000);
    assert.equal(parcelas.length, 3);
    let docs = await todos();
    assert.deepEqual(docs.map((d) => [d.id, d.parcela, d.valor, d.data, d.status, d.grupoParcelas]), [
      [ID, 1, 66.67, "2026-12-08", "PENDENTE", String(ID)],
      [1765300000001, 2, 66.67, "2027-01-08", "PENDENTE", String(ID)],
      [1765300000002, 3, 66.66, "2027-02-08", "PENDENTE", String(ID)],
    ]);
    assert.ok(docs.every((d) => d.origem === "Loja Nuvens" && d.valorTotal === 200));

    // Parcelar de novo: recusado.
    await assert.rejects(ValeParcelas.parcelarNoFirestore(sdk, fin.db, ID, 2), /já está parcelado/);

    // Descontar a parcela 2 com o fluxo seguro de status (o mesmo do botão "Descontar do Salário").
    const ref2 = fs.doc(fin.db, "rh_pagamentos", "1765300000001");
    await fs.runTransaction(fin.db, async (t) => {
      const s = await t.get(ref2);
      t.update(ref2, ValeStatus.calcularAtualizacao(s.data(), "PAGO", "uid-fin", fs.serverTimestamp()).patch);
    });
    // Com uma parcela descontada, não junta.
    await assert.rejects(ValeParcelas.juntarNoFirestore(sdk, fin.db, String(ID)), /já foi descontada/);
    assert.equal((await todos()).length, 3);

    // Desfaz o desconto e junta: volta a ser um vale só, com o id original e sem campos de parcela.
    await fs.runTransaction(fin.db, async (t) => {
      const s = await t.get(ref2);
      t.update(ref2, ValeStatus.calcularAtualizacao(s.data(), "PENDENTE", "uid-fin", fs.serverTimestamp()).patch);
    });
    const {juntado, apagados} = await ValeParcelas.juntarNoFirestore(sdk, fin.db, String(ID));
    assert.deepEqual(apagados, ["1765300000001", "1765300000002"]);
    assert.equal(juntado.valor, 200);
    docs = await todos();
    assert.equal(docs.length, 1);
    assert.equal(docs[0].valor, 200);
    assert.equal(docs[0].desc, "Loja Nuvens, venda #12: 2x Perfume");
    assert.ok(!("grupoParcelas" in docs[0]) && !("parcela" in docs[0]));
    assert.equal(docs[0].status, "PENDENTE");

    console.log("Parcelamento do vale: 12 conferências passaram contra as regras do banco 'sera'.");
  } finally {
    await Promise.all([deleteApp(fin.app), deleteApp(pres.app)]);
  }
}

run().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
