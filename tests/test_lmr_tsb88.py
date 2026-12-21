"""TSB-88.1-D criteria against the bulletin's own worked examples."""
import math

from propmap import lmr


def test_fpt_example_section_5_2():
    # 12.5 kHz analog, static threshold -116 dBm, Cs/N 7 dB, DAQ 3.0 Cf/N 23 dB -> FPT -100 dBm
    assert lmr.fpt_dbm("fm12", -116, 3.0) == -100.0


def test_table_a1_values():
    assert lmr.fpt_dbm("fm25", -119, 3.0) == -106.0      # -119 - 4 + 17
    assert lmr.fpt_dbm("fm25", -119, 3.4) == -103.0
    assert math.isclose(lmr.fpt_dbm("dmr", -119, 3.0), -110.0)


def test_tile_reliability_example_section_5_3_4():
    # margin 8.2 dB less 1 dB uncertainty, sigma 5.6 dB -> Z 1.286 -> 90.1%
    assert round(float(lmr.tile_reliability(8.2 - 1.0, 5.6)), 3) == 0.901
    assert float(lmr.tile_reliability(0.0, 8.0)) == 0.5
    assert float(lmr.tile_reliability(-math.inf, 8.0)) == 0.0


def test_portable_antenna_table_d4():
    assert math.isclose(lmr.portable_gain_dbi(146.0), -10 + 2.15)
    assert math.isclose(lmr.portable_gain_dbi(445.0), -6 + 2.15)
    assert math.isclose(lmr.portable_gain_dbi(860.0), -5 + 2.15)
