from shelf.catalog import Catalog
from shelf import pricing


def test_find():
    assert Catalog().find("x") == "x"
