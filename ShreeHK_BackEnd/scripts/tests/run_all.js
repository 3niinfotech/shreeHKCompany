const { runF1Tests } = require("./f1_stock_posting.test.js");
const { runE2ETests } = require("./e2e_acceptance.test.js");
const { runLabNatural55Tests } = require("./lab_natural_5_5.test.js");
const { runMergeCost56Tests } = require("./merge_cost_5_6.test.js");
const { runEinvoice85Tests } = require("./einvoice_8_5.test.js");
const { runKarigar112Tests } = require("./karigar_11_2.test.js");
const { runTallyPhase2RoundATests } = require("./tally_phase2_round_a.test.js");
const { runTallyPhase2RoundBTests } = require("./tally_phase2_round_b.test.js");

(async () => {
  try {
    const f1 = await runF1Tests();
    const e2e = await runE2ETests();
    const ln55 = await runLabNatural55Tests();
    const mc56 = await runMergeCost56Tests();
    const ei85 = await runEinvoice85Tests();
    const kg112 = await runKarigar112Tests();
    const t2a = await runTallyPhase2RoundATests();
    const t2b = await runTallyPhase2RoundBTests();
    const totalPass = f1.pass + e2e.pass + ln55.pass + mc56.pass + ei85.pass + kg112.pass + t2a.pass + t2b.pass;
    const totalFail = f1.fail + e2e.fail + ln55.fail + mc56.fail + ei85.fail + kg112.fail + t2a.fail + t2b.fail;
    console.log(`\nACCOUNTING_REGRESSION_TOTAL: PASS=${totalPass} FAIL=${totalFail} (F1=${f1.pass}/${f1.pass + f1.fail}, E2E=${e2e.pass}/${e2e.pass + e2e.fail}, 5.5=${ln55.pass}/${ln55.pass + ln55.fail}, 5.6=${mc56.pass}/${mc56.pass + mc56.fail}, 8.5=${ei85.pass}/${ei85.pass + ei85.fail}, 11.2=${kg112.pass}/${kg112.pass + kg112.fail}, T2A=${t2a.pass}/${t2a.pass + t2a.fail}, T2B=${t2b.pass}/${t2b.pass + t2b.fail})`);
    process.exit(totalFail > 0 ? 1 : 0);
  } catch (err) {
    console.error("REGRESSION_CRASH:", err?.message || err);
    process.exit(1);
  }
})();
