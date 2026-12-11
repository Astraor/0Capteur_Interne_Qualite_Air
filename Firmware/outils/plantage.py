#!/usr/bin/env python3
# Analyse d'un plantage de la carte (à lancer sur le poste de développement, dans le dossier Firmware).
#
#   python outils/plantage.py texte [fichier.txt]
#       Traduit en noms de fonctions et lignes de code toutes les adresses d'un texte copié de la console (démarrage
#       après un plantage, « plantages », « plantages detail », « status »...). Sans fichier : coller le texte puis
#       Ctrl+D (Linux / macOS) ou Ctrl+Z puis Entrée (Windows).
#
#   python outils/plantage.py vidage [--port COM5]
#       Lit par le câble USB le vidage mémoire complet (core dump) qu'ESP-IDF écrit en flash à chaque plantage
#       (partition « coredump » de partitions_mair.csv) : toutes les tâches, leurs registres, leurs piles. Le fichier
#       est gardé dans Firmware/elf/vidages/ ; s'il est installé, « esp-coredump » (pip install esp-coredump) l'analyse.
#       Aussi : « pio run -t plantage ».
#
# Le bon firmware.elf est retrouvé seul dans Firmware/elf/ grâce à l'empreinte ELF notée par la carte (outils/ota.py y
# range une copie à chaque compilation). Sinon : --elf chemin/vers/firmware.elf.
# Aucun paquet à installer pour « texte » : seulement la chaîne de compilation de PlatformIO (addr2line), déjà présente.
import argparse
import glob
import os
import re
import shutil
import subprocess
import sys
import time

ICI = os.path.dirname(os.path.abspath(__file__))
PROJET = os.path.dirname(ICI)                       # dossier Firmware
DOSSIER_ELF = os.path.join(PROJET, "elf")
PIO = os.path.join(os.path.expanduser("~"), ".platformio", "packages")


def trouver_outil(nom, dossier_outils=None):
    """xtensa-esp32-elf-<nom> : dossier donné, puis PlatformIO, puis le PATH."""
    exe = "xtensa-esp32-elf-" + nom + (".exe" if os.name == "nt" else "")
    candidats = []
    if dossier_outils:
        candidats.append(os.path.join(dossier_outils, exe))
    for paquet in ("toolchain-xtensa-esp32", "toolchain-xtensa-esp-elf", "tool-xtensa-esp-elf-gdb"):
        candidats.append(os.path.join(PIO, paquet, "bin", exe))
    for c in candidats:
        if os.path.isfile(c):
            return c
    return shutil.which(exe)


def trouver_elf(empreintes, elf_donne=None):
    """Le firmware.elf dont l'empreinte SHA-256 commence par l'une des empreintes trouvées."""
    if elf_donne:
        return elf_donne
    fichiers = glob.glob(os.path.join(DOSSIER_ELF, "*.elf"))
    for e in empreintes:
        e = e.lower()
        for f in fichiers:
            nom = os.path.basename(f)[:-4]
            sha = nom.split("_")[-1]
            if sha and (e.startswith(sha) or sha.startswith(e)):
                return f
    return None


def est_adresse_code(v):
    return 0x40000000 <= v < 0x40400000


def traduire(adresses, elf, addr2line):
    """{adresse: "fonction à fichier:ligne"} (une seule exécution d'addr2line pour toutes)."""
    if not adresses:
        return {}
    liste = sorted(adresses)
    r = subprocess.run([addr2line, "-pfiaC", "-e", elf] + ["0x%08x" % a for a in liste], capture_output=True, text=True)
    resultat, courant = {}, None
    for ligne in r.stdout.splitlines():
        m = re.match(r"^0x([0-9a-fA-F]{8}): (.*)$", ligne)
        if m:
            courant = int(m.group(1), 16)
            resultat[courant] = m.group(2).strip()
        elif courant is not None and ligne.strip().startswith("(inlined by)"):
            resultat[courant] += "\n        " + ligne.strip()
    return resultat


def commande_texte(args):
    texte = open(args.fichier, encoding="utf-8", errors="replace").read() if args.fichier else sys.stdin.read()
    empreintes = re.findall(r"(?:ELF SHA256|ELF)\s*:?\s*([0-9a-fA-F]{16,64})", texte)
    elf = trouver_elf(empreintes, args.elf)
    if elf is None:
        print("Aucun firmware.elf trouvé pour l'empreinte %s dans %s." % (", ".join(sorted(set(empreintes))) or "(aucune dans le texte)",
                                                                       DOSSIER_ELF))
        print("Donner le bon fichier avec --elf (celui de la version qui a planté : les adresses changent à chaque compilation).")
        return 1
    addr2line = trouver_outil("addr2line", args.outils)
    if addr2line is None:
        print("xtensa-esp32-elf-addr2line introuvable : compiler une fois avec PlatformIO, ou donner --outils <dossier bin>.")
        return 1
    adresses = {int(a, 16) for a in re.findall(r"0x([0-9a-fA-F]{8})\b", texte)}
    adresses |= {int(a, 16) for a in re.findall(r"(?<![0-9a-fA-Fx])(4[0-3][0-9a-fA-F]{6})(?![0-9a-fA-F])", texte)}   # mots de la pile
    adresses = {a for a in adresses if est_adresse_code(a)}
    noms = traduire(adresses, elf, addr2line)
    print("firmware.elf : %s" % elf)
    print()
    for ligne in texte.splitlines():
        print(ligne)
        vues = []
        for a in re.findall(r"0x([0-9a-fA-F]{8})\b|(?<![0-9a-fA-Fx])(4[0-3][0-9a-fA-F]{6})(?![0-9a-fA-F])", ligne):
            v = int(a[0] or a[1], 16)
            if v in noms and v not in vues and "??" not in noms[v]:
                vues.append(v)
        for v in vues:
            print("      0x%08x = %s" % (v, noms[v]))
    return 0


def lire_partition_coredump():
    """(offset, taille) de la partition coredump dans partitions_mair.csv."""
    for ligne in open(os.path.join(PROJET, "partitions_mair.csv"), encoding="utf-8"):
        champs = [c.strip() for c in ligne.split("#")[0].split(",")]
        if len(champs) >= 5 and champs[2] == "coredump":
            return int(champs[3], 0), int(champs[4], 0)
    return 0x3F0000, 0x10000


def trouver_esptool():
    for c in (os.path.join(PIO, "tool-esptoolpy", "esptool.py"),):
        if os.path.isfile(c):
            return [sys.executable, c]
    try:
        import esptool  # noqa: F401
        return [sys.executable, "-m", "esptool"]
    except ImportError:
        return None


def empreinte_vidage(donnees):
    """Empreinte du programme notée par ESP-IDF dans le vidage (note « ESP_CORE_DUMP_INFO »)."""
    i = donnees.find(b"ESP_CORE_DUMP_INFO")
    if i < 0:
        return None
    m = re.search(rb"[0-9a-f]{16,64}", donnees[i:i + 200])
    return m.group(0).decode() if m else None


def commande_vidage(args):
    esptool = trouver_esptool()
    if esptool is None:
        print("esptool introuvable (normalement dans ~/.platformio/packages/tool-esptoolpy) : « pip install esptool ».")
        return 1
    offset, taille = lire_partition_coredump()
    os.makedirs(os.path.join(DOSSIER_ELF, "vidages"), exist_ok=True)
    sortie = os.path.join(DOSSIER_ELF, "vidages", "vidage_%s.bin" % time.strftime("%Y%m%d_%H%M%S"))
    cmd = esptool + ["--chip", "esp32"] + (["--port", args.port] if args.port else []) + \
        ["--baud", "460800", "read_flash", hex(offset), hex(taille), sortie]
    print("Lecture du vidage (partition coredump, %d Ko) : %s" % (taille // 1024, " ".join(cmd)))
    if subprocess.run(cmd).returncode != 0:
        print("Lecture impossible (port ? moniteur série ouvert ailleurs ?).")
        return 1
    donnees = open(sortie, "rb").read()
    if donnees[:4] == b"\xff\xff\xff\xff" or len(donnees.rstrip(b"\xff")) < 64:
        print("La partition est vide : aucun plantage enregistré depuis le dernier effacement.")
        return 0
    sha = empreinte_vidage(donnees)
    print("Vidage gardé : %s | empreinte du programme planté : %s" % (sortie, sha or "?"))
    elf = trouver_elf([sha] if sha else [], args.elf)
    if elf is None:
        print("Pas de firmware.elf pour cette empreinte dans %s : donner --elf (le fichier de LA version qui a planté)." % DOSSIER_ELF)
        return 1
    print("firmware.elf : %s" % elf)
    gdb = trouver_outil("gdb", args.outils)
    try:
        import esp_coredump  # noqa: F401
    except ImportError:
        print()
        print("Pour l'analyse complète (toutes les tâches, piles, variables) :")
        print("  pip install esp-coredump")
        print("  esp-coredump info_corefile --core %s --core-format raw%s %s" % (sortie, (" --gdb " + gdb) if gdb else "", elf))
        if gdb is None:
            print("  (gdb Xtensa introuvable : paquet PlatformIO « tool-xtensa-esp-elf-gdb », installé avec le débogage de PlatformIO)")
        return 0
    cmd = [sys.executable, "-m", "esp_coredump", "info_corefile", "--core", sortie, "--core-format", "raw"]
    if gdb:
        cmd += ["--gdb", gdb]
    cmd.append(elf)
    print(" ".join(cmd))
    return subprocess.run(cmd).returncode


def main():
    p = argparse.ArgumentParser(description="Analyse d'un plantage de la carte La Bonne M'Air")
    sous = p.add_subparsers(dest="commande", required=True)
    t = sous.add_parser("texte", help="traduit les adresses d'un texte copié de la console")
    t.add_argument("fichier", nargs="?")
    v = sous.add_parser("vidage", help="lit le core dump de la carte (câble USB) et l'analyse")
    v.add_argument("--port")
    for s in (t, v):
        s.add_argument("--elf", help="firmware.elf de la version qui a planté (sinon cherché dans Firmware/elf/)")
        s.add_argument("--outils", help="dossier bin de la chaîne Xtensa (sinon celle de PlatformIO)")
    args = p.parse_args()
    return commande_texte(args) if args.commande == "texte" else commande_vidage(args)


if __name__ == "__main__":
    sys.exit(main())
