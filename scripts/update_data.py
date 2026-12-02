"""
Descarga y procesa la serie histórica completa de Producción de Petróleo y Gas
por Pozo (Capítulo IV) desde la API CKAN de Datos Energía / Datos Argentina.

Unidades de salida en data/produccion.json:
- Oil: kboe/d = (prod_pet [m3/mes] / 1000) * 6.28981 / dias_del_mes
- Gas (volumen físico): MMm3/d = (prod_gas [Mm3/mes] / 1000) / dias_del_mes
- Gas (equivalente para Total): kboe/d = (prod_gas [Mm3/mes] / 1000) * 5.88577707833333 / dias_del_mes
"""

import calendar
import io
import json
import os
import re
import sys
from datetime import datetime, timezone, timedelta
from typing import List, Dict, Tuple

import pandas as pd
import requests

OIL_TO_KBOE = 6.28981
GAS_TO_KBOE = 5.88577707833333

CKAN_ENDPOINTS = [
    ("https://datos.energia.gob.ar/api/3/action/package_show", {"id": "produccion-de-petroleo-y-gas-por-pozo"}),
    ("https://datos.gob.ar/api/3/action/package_show", {"id": "energia-produccion-petroleo-gas-por-pozo-capitulo-iv"}),
    ("https://datos.energia.gob.ar/api/3/action/package_search", {"q": "produccion de petroleo y gas por pozo", "rows": 5}),
    ("https://datos.gob.ar/api/3/action/package_search", {"q": "produccion petroleo gas pozo capitulo iv", "rows": 5}),
]

HEADERS = {
    "User-Agent": "Monitor-Produccion-Hidrocarburos-Argentina/1.0 (GitHub Actions)"
}


def discover_csv_resources() -> List[Dict[str, str]]:
    """Consulta la API CKAN de Datos Energía / Datos Argentina y obtiene los CSV del Capítulo IV."""
    resources = []
    for url, params in CKAN_ENDPOINTS:
        try:
            print(f"[INFO] Consultando API CKAN: {url} ...")
            resp = requests.get(url, params=params, headers=HEADERS, timeout=45)
            resp.raise_for_status()
            payload = resp.json()
            if not payload.get("success"):
                continue

            result = payload.get("result", {})
            packages = result.get("results", [result]) if "results" in result else [result]

            for pkg in packages:
                pkg_resources = pkg.get("resources", [])
                csvs = [
                    r for r in pkg_resources
                    if str(r.get("format", "")).upper() == "CSV"
                    or str(r.get("url", "")).lower().endswith(".csv")
                ]
                if csvs:
                    resources = csvs
                    print(f"[INFO] Dataset encontrado: '{pkg.get('title')}' ({len(csvs)} CSVs)")
                    break
            if resources:
                break
        except Exception as exc:
            print(f"[WARN] Falló consulta a {url}: {exc}")

    if not resources:
        raise RuntimeError("No se encontraron recursos CSV de Capítulo IV en la API de Datos Argentina.")

    # Evitar duplicar si existe un CSV separado solo de "no convencional" junto a los archivos completos por año
    filtered = []
    has_general_files = any(
        "no-convencional" not in (r.get("url", "") + " " + r.get("name", "")).lower()
        and "no_convencional" not in (r.get("url", "") + " " + r.get("name", "")).lower()
        and "no convencional" not in (r.get("name", "")).lower()
        for r in resources
    )

    for r in resources:
        name = (r.get("name") or "").lower()
        res_url = (r.get("url") or "").strip()
        if not res_url:
            continue
        is_non_conv_subset = (
            "no-convencional" in res_url.lower()
            or "no_convencional" in res_url.lower()
            or "no convencional" in name
        )
        if has_general_files and is_non_conv_subset:
            print(f"[INFO] Omitiendo subconjunto 'no convencional' para evitar doble conteo: {r.get('name')}")
            continue
        filtered.append({"name": r.get("name") or res_url.split("/")[-1], "url": res_url})

    return filtered


def normalize_col(col: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", col.strip().lower()).strip("_")


def classify_resource(tipo: str, sub_tipo: str) -> str:
    combined = f"{sub_tipo or ''} {tipo or ''}".upper()
    if "SHALE" in combined:
        return "Shale"
    if "TIGHT" in combined:
        return "Tight"
    # Cualquier registro convencional, vacío o sin clasificar pasa a Convencional
    return "Convencional"


def clean_label(val: object, default: str = "Sin dato") -> str:
    if pd.isna(val):
        return default
    s = str(val).strip()
    if not s or s.lower() in {"nan", "none", "null", "sin dato", "sin clasificar", "-"}:
        return default
    return re.sub(r"\s+", " ", s)


def process_csv_stream(url: str, name: str) -> pd.DataFrame:
    """Descarga un CSV en streaming y lo agrega por (anio, mes, cuenca, provincia, empresa, recurso)."""
    print(f"[INFO] Descargando y procesando: {name}")
    resp = requests.get(url, headers=HEADERS, stream=True, timeout=180)
    resp.raise_for_status()

    # Leer por chunks para mantener bajo consumo de memoria en GitHub Actions
    chunks_agg = []
    # Detectar separador en los primeros bytes
    raw_bytes = resp.content
    sample = raw_bytes[:4096].decode("utf-8", errors="ignore")
    sep = ";" if sample.count(";") > sample.count(",") else ","

    reader = pd.read_csv(
        io.BytesIO(raw_bytes),
        sep=sep,
        chunksize=150_000,
        low_memory=False,
        encoding_errors="replace",
    )

    for chunk in reader:
        col_map = {c: normalize_col(c) for c in chunk.columns}
        chunk.rename(columns=col_map, inplace=True)

        # Identificar columnas clave con tolerancia a variaciones de nombre
        col_anio = next((c for c in ["anio", "ano", "year"] if c in chunk.columns), None)
        col_mes = next((c for c in ["mes", "month"] if c in chunk.columns), None)
        col_pet = next((c for c in ["prod_pet", "petroleo", "produccion_petroleo"] if c in chunk.columns), None)
        col_gas = next((c for c in ["prod_gas", "gas", "produccion_gas"] if c in chunk.columns), None)

        if not (col_anio and col_mes and col_pet and col_gas):
            continue

        col_cuenca = next((c for c in ["cuenca", "cuenca_nombre"] if c in chunk.columns), None)
        col_prov = next((c for c in ["provincia", "provincia_nombre"] if c in chunk.columns), None)
        col_emp = next((c for c in ["empresa", "empresa_informante", "operador", "productor"] if c in chunk.columns), None)
        col_tipo = next((c for c in ["tipo_de_recurso", "tiporecurso", "tipo_recurso"] if c in chunk.columns), None)
        col_sub = next((c for c in ["sub_tipo_recurso", "subtiporecurso", "subtipo_recurso"] if c in chunk.columns), None)

        df = pd.DataFrame()
        df["anio"] = pd.to_numeric(chunk[col_anio], errors="coerce")
        df["mes"] = pd.to_numeric(chunk[col_mes], errors="coerce")
        df["prod_pet"] = pd.to_numeric(chunk[col_pet], errors="coerce").fillna(0.0)
        df["prod_gas"] = pd.to_numeric(chunk[col_gas], errors="coerce").fillna(0.0)

        df = df.dropna(subset=["anio", "mes"])
        df["anio"] = df["anio"].astype(int)
        df["mes"] = df["mes"].astype(int)
        df = df[(df["mes"] >= 1) & (df["mes"] <= 12) & (df["anio"] >= 1990) & (df["anio"] <= 2100)]
        df = df[(df["prod_pet"] > 0) | (df["prod_gas"] > 0)]

        if df.empty:
            continue

        idx = df.index
        df["cuenca"] = chunk.loc[idx, col_cuenca].map(clean_label) if col_cuenca else "Sin dato"
        df["provincia"] = chunk.loc[idx, col_prov].map(clean_label) if col_prov else "Sin dato"
        df["empresa"] = chunk.loc[idx, col_emp].map(clean_label) if col_emp else "Sin dato"

        tipo_series = chunk.loc[idx, col_tipo].fillna("").astype(str) if col_tipo else pd.Series("", index=idx)
        sub_series = chunk.loc[idx, col_sub].fillna("").astype(str) if col_sub else pd.Series("", index=idx)
        df["recurso"] = [classify_resource(t, s) for t, s in zip(tipo_series, sub_series)]

        grouped = df.groupby(
            ["anio", "mes", "cuenca", "provincia", "empresa", "recurso"],
            as_index=False
        )[["prod_pet", "prod_gas"]].sum()
        chunks_agg.append(grouped)

    if not chunks_agg:
        return pd.DataFrame(columns=["anio", "mes", "cuenca", "provincia", "empresa", "recurso", "prod_pet", "prod_gas"])

    full = pd.concat(chunks_agg, ignore_index=True)
    return full.groupby(
        ["anio", "mes", "cuenca", "provincia", "empresa", "recurso"],
        as_index=False
    )[["prod_pet", "prod_gas"]].sum()


def build_json(df_all: pd.DataFrame, output_path: str) -> None:
    """Aplica conversiones de unidades con días exactos del mes y guarda JSON compacto."""
    # Agrupar final por si dos archivos compartían registros (si un mismo año aparece en dos CSV distintos,
    # nos quedamos con la suma consolidada por archivo para evitar duplicados de año completo)
    df_all["days"] = [calendar.monthrange(int(y), int(m))[1] for y, m in zip(df_all["anio"], df_all["mes"])]

    df_all["oil_kboed"] = (df_all["prod_pet"] / 1000.0) * OIL_TO_KBOE / df_all["days"]
    df_all["gas_mm3d"] = (df_all["prod_gas"] / 1000.0) / df_all["days"]
    df_all["gas_kboed"] = (df_all["prod_gas"] / 1000.0) * GAS_TO_KBOE / df_all["days"]

    df_all = df_all[(df_all["oil_kboed"] > 1e-6) | (df_all["gas_mm3d"] > 1e-6)].copy()
    df_all.sort_values(["anio", "mes", "cuenca", "provincia", "empresa", "recurso"], inplace=True)

    cuencas = sorted(df_all["cuenca"].unique().tolist())
    provincias = sorted(df_all["provincia"].unique().tolist())
    empresas = sorted(df_all["empresa"].unique().tolist())
    recursos = ["Convencional", "Shale", "Tight"]

    c_idx = {v: i for i, v in enumerate(cuencas)}
    p_idx = {v: i for i, v in enumerate(provincias)}
    e_idx = {v: i for i, v in enumerate(empresas)}
    r_idx = {v: i for i, v in enumerate(recursos)}

    rows = [
        [
            int(r.anio),
            int(r.mes),
            c_idx[r.cuenca],
            p_idx[r.provincia],
            e_idx[r.empresa],
            r_idx[r.recurso],
            round(float(r.oil_kboed), 4),
            round(float(r.gas_mm3d), 4),
            round(float(r.gas_kboed), 4),
        ]
        for r in df_all.itertuples(index=False)
    ]

    art_tz = timezone(timedelta(hours=-3))
    now_art = datetime.now(art_tz).strftime("%d/%m/%Y %H:%M ART")

    payload = {
        "updated_at": now_art,
        "source": "Secretaría de Energía — Capítulo IV (datos.energia.gob.ar / datos.gob.ar)",
        "cuencas": cuencas,
        "provincias": provincias,
        "empresas": empresas,
        "recursos": recursos,
        "rows": rows,
    }

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

    size_mb = os.path.getsize(output_path) / (1024 * 1024)
    print(f"[OK] Archivo generado: {output_path} ({len(rows):,} filas, {size_mb:.2f} MB)")


def main() -> None:
    resources = discover_csv_resources()
    frames = []
    seen_years_from_annual = set()

    for res in resources:
        try:
            df = process_csv_stream(res["url"], res["name"])
            if df.empty:
                continue
            years_in_file = set(df["anio"].unique().tolist())
            # Si un archivo histórico solapa años ya descargados, filtramos años duplicados
            new_years = years_in_file - seen_years_from_annual
            if not new_years:
                print(f"[INFO] Archivo {res['name']} solo contiene años ya cargados; omitiendo duplicado.")
                continue
            df = df[df["anio"].isin(new_years)]
            seen_years_from_annual.update(new_years)
            frames.append(df)
        except Exception as exc:
            print(f"[WARN] Error procesando {res['name']}: {exc}")

    if not frames:
        print("[ERROR] No se pudo procesar ningún archivo CSV.", file=sys.stderr)
        sys.exit(1)

    df_all = pd.concat(frames, ignore_index=True)
    df_all = df_all.groupby(
        ["anio", "mes", "cuenca", "provincia", "empresa", "recurso"],
        as_index=False
    )[["prod_pet", "prod_gas"]].sum()

    build_json(df_all, os.path.join("data", "produccion.json"))


if __name__ == "__main__":
    main()
