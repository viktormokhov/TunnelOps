from app.clients import amnezia_clients as ac


def test_parse_interface_skips_commented_awg_params():
    conf = """[Interface]
ListenPort = 997
Jc = 4
# Jc = 99
S1 = 46
"""
    iface = ac._parse_interface(conf)
    assert iface["params"]["Jc"] == "4"
    assert iface["params"]["S1"] == "46"


def test_parse_interface_reads_commented_i1_template():
    conf = """[Interface]
Jc = 4
# I1 = <r 2><b 0xdeadbeef>
S1 = 46
"""
    iface = ac._parse_interface(conf)
    assert iface["params"]["I1"] == "<r 2><b 0xdeadbeef>"
    assert iface["params"]["Jc"] == "4"