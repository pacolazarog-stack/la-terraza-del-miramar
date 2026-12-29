"""Visibilidad tridimensional de superficies rectangulares. Coordenadas en metros."""
import argparse
import json
from pathlib import Path

import numpy as np


def primera_interseccion(ojo, direcciones, triangulos):
    """Distancia en metros al primer obstáculo de cada rayo unitario."""
    dist = np.full(len(direcciones), np.inf)
    for a, b, c in triangulos:
        ab, ac = b - a, c - a
        cruz = np.cross(direcciones, ac)
        det = cruz @ ab
        valido = np.abs(det) > 1e-10
        inv = np.divide(1, det, out=np.zeros_like(det), where=valido)
        delta = ojo - a
        u = (cruz @ delta) * inv
        aux = np.cross(delta, ab)
        v = (direcciones @ aux) * inv
        t = (ac @ aux) * inv
        impacto = valido & (u >= -1e-10) & (v >= -1e-10)
        impacto &= (u + v <= 1 + 1e-10) & (t > 1e-7)
        np.minimum(dist, np.where(impacto, t, np.inf), out=dist)
    return dist


def medir(ojo, hueco, triangulos, paso):
    a = np.asarray(hueco["base_izquierda"], float)
    b = np.asarray(hueco["base_derecha"], float)
    c = (np.asarray(hueco["tercer_vertice"], float)
         if "tercer_vertice" in hueco else a + np.array([0., 0., float(hueco["altura"])]))
    ancho, alto = np.linalg.norm(b - a), np.linalg.norm(c - a)
    if ancho <= 0 or alto <= 0:
        raise ValueError(f'Superficie degenerada: {hueco["id"]}')
    eje, vertical = (b - a) / ancho, (c - a) / alto
    if abs(eje @ vertical) > 1e-6:
        raise ValueError(f'Los lados deben ser perpendiculares: {hueco["id"]}')
    nx, nz = int(np.ceil(ancho / paso)), int(np.ceil(alto / paso))
    dx, dz = ancho / nx, alto / nz
    xs, zs = np.meshgrid((np.arange(nx) + .5) * dx, (np.arange(nz) + .5) * dz)
    puntos = a + xs.ravel()[:, None] * eje + zs.ravel()[:, None] * vertical
    vector = puntos - ojo
    llegada = np.linalg.norm(vector, axis=1)
    if np.any(llegada < 1e-7):
        raise ValueError("El observador coincide con una muestra del hueco")
    rayos = vector / llegada[:, None]
    choque = primera_interseccion(ojo, rayos, triangulos)
    libre = choque > llegada + 1e-7
    mapa = libre.reshape(nz, nx)
    columnas = mapa.any(axis=0)
    # Subtensión horizontal a partir de las columnas visibles, sin sumar las filas.
    es_vertical = abs(eje[2]) < 1e-6 and abs(abs(vertical[2]) - 1) < 1e-6
    ancho_angular = None
    if es_vertical:
        bordes = a + np.linspace(0, ancho, nx + 1)[:, None] * eje
        vectores = bordes - ojo
        angulos = np.unwrap(np.arctan2(vectores[:, 1], vectores[:, 0]))
        ancho_angular = round(float(np.degrees(np.abs(np.diff(angulos))[columnas].sum())), 4)
    # Ángulo sólido exacto de cada celda clasificada visible por su centro.
    mitad_u, mitad_v = dx * eje / 2, dz * vertical / 2
    centros = vector[libre]
    q0, q1 = centros - mitad_u - mitad_v, centros + mitad_u - mitad_v
    q2, q3 = centros + mitad_u + mitad_v, centros - mitad_u + mitad_v

    def angulo_triangulo(x, y, z):
        X, Y, Z = (np.linalg.norm(q, axis=1) for q in (x, y, z))
        producto = lambda m, n: np.sum(m * n, axis=1)
        numerador = np.abs(producto(x, np.cross(y, z)))
        denominador = X * Y * Z + producto(x, y) * Z + producto(y, z) * X + producto(z, x) * Y
        return 2 * np.arctan2(numerador, denominador)

    angulo_solido = float((angulo_triangulo(q0, q1, q2) + angulo_triangulo(q0, q2, q3)).sum())
    # Longitud horizontal recorrida dentro tras cruzar el hueco, hasta el primer obstáculo.
    cerrados = libre & np.isfinite(choque)
    alcance = (choque[cerrados] - llegada[cerrados]) * np.linalg.norm(rayos[cerrados, :2], axis=1)
    cotas = puntos[libre, 2]
    semialtura_celda = abs(mitad_u[2]) + abs(mitad_v[2])
    return {
        "hueco": hueco["id"],
        "visible": bool(libre.any()),
        "area_visible_m2": round(float(libre.sum() * dx * dz), 6),
        "porcentaje_visible": round(float(libre.mean() * 100), 4),
        "ancho_angular_horizontal_grados": ancho_angular,
        "angulo_solido_visible_estereorradianes": round(angulo_solido, 7),
        "cota_visible_inferior_m": round(float(cotas.min() - semialtura_celda), 4) if cotas.size else None,
        "cota_visible_superior_m": round(float(cotas.max() + semialtura_celda), 4) if cotas.size else None,
        "altura_visible_acumulada_por_columna_m": np.round(mapa.sum(axis=0) * dz, 4).tolist(),
        "alcance_horizontal_maximo_medido_m": round(float(alcance.max()), 4) if alcance.size else None,
        "rayos_visibles_sin_tope_modelado": int((libre & ~np.isfinite(choque)).sum()),
        "malla": {"paso_horizontal_m": dx, "paso_vertical_m": dz, "filas": nz, "columnas": nx},
        "mapa_visible_de_abajo_arriba": ["".join("1" if c else "0" for c in fila) for fila in mapa],
    }


def ejecutar(datos, paso):
    if not np.isfinite(paso) or paso <= 0:
        raise ValueError("El paso debe ser un número positivo")
    resultados = []
    for escenario in datos["escenarios"]:
        triangulos = np.asarray(escenario["triangulos_opacos"], float).reshape(-1, 3, 3)
        observaciones = []
        recuento = {h["id"]: 0 for h in datos["huecos"]}
        algun_hueco = 0
        for obs in datos["observadores"]:
            ojo = np.asarray(obs["ojo"], float)
            medidas = [medir(ojo, h, triangulos, paso) for h in datos["huecos"]]
            alguno = any(m["visible"] for m in medidas)
            algun_hueco += int(alguno)
            for m in medidas:
                recuento[m["hueco"]] += int(m["visible"])
            observaciones.append({"observador": obs["id"], "medidas": medidas})
        resultados.append({"escenario": escenario["id"], "observadores_totales": len(observaciones),
                           "observadores_que_ven_algun_hueco": algun_hueco,
                           "observadores_por_hueco": recuento, "detalle": observaciones})
    return resultados


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("modelo", type=Path)
    cli.add_argument("--paso", type=float, default=.05, help="Paso máximo de muestreo en metros")
    cli.add_argument("--salida", type=Path, default=Path("resultado.json"))
    cli.add_argument("--nube", type=Path, help="Nube original para inspeccionar sus metadatos")
    args = cli.parse_args()
    datos = json.loads(args.modelo.read_text(encoding="utf-8"))
    referencia = None
    if args.nube:
        from referencia_nube import inspeccionar

        referencia = inspeccionar(args.nube)
        if referencia["estado"] == "conflicto":
            cli.error("Referencias incompatibles. Inspeccione la nube con referencia_nube.py.")
        if referencia["estado"].startswith("declarado") and (
                not referencia["horizontal_en_metros"] or
                referencia["factor_vertical_a_metros"] not in (1, None)):
            cli.error("La nube declara ejes incompatibles con un cálculo métrico directo.")
    resultados = ejecutar(datos, args.paso)
    if referencia is not None:
        resultados = {"referencia_nube": referencia, "resultados": resultados}
    args.salida.write_text(json.dumps(resultados, indent=2, ensure_ascii=False,
                                     allow_nan=False) + "\n", encoding="utf-8")
