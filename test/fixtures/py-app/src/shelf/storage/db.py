import sqlite3
import shelf.nowhere


def connect(path):
    return sqlite3.connect(path)


class Row(dict):
    pass
