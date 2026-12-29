"""Inspección de los metadatos de referencia. No transforma coordenadas."""
import argparse
import json
from pathlib import Path


def inspeccionar(nube):
    from pyproj import CRS
    from pyproj.exceptions import CRSError

    nube = Path(nube)
    if not nube.is_file():
        raise FileNotFoundError(nube)
    candidatos = []
    avisos = []
    if nube.suffix.lower() in {".las", ".laz"}:
        import laspy

        with laspy.open(nube, read_evlrs=True) as lector:
            for prefer_wkt in (True, False):
                crs = lector.header.parse_crs(prefer_wkt=prefer_wkt)
                if crs is not None and not any(crs.equals(c) for _, c in candidatos):
                    candidatos.append(("cabecera LAS/LAZ", crs))
    else:
        avisos.append("Para este formato se comprueba la referencia auxiliar. No se lee su cabecera.")

    auxiliares = dict.fromkeys((nube.with_suffix(".prj"), nube.with_suffix(".wkt"),
                                nube.with_name(nube.name + ".prj"), nube.with_name(nube.name + ".wkt")))
    for fichero in auxiliares:
        if fichero.is_file():
            try:
                crs = CRS.from_user_input(fichero.read_text(encoding="utf-8-sig"))
            except (CRSError, ValueError, UnicodeError) as error:
                avisos.append(f"Referencia auxiliar ilegible en {fichero.name}: {error}")
            else:
                candidatos.append((fichero.name, crs))

    informe = {"archivo": nube.name, "estado": "desconocido", "avisos": avisos}
    if not candidatos:
        avisos.append("La magnitud de X e Y por sí sola no identifica el sistema de referencia.")
        return informe
    fuente, crs = candidatos[0]
    informe["fuentes"] = [nombre for nombre, _ in candidatos]
    if any(not crs.equals(c, ignore_axis_order=True) for _, c in candidatos[1:]):
        informe["estado"] = "conflicto"
        informe["declaraciones"] = [{"fuente": n, "nombre": c.name, "wkt": c.to_wkt()}
                                    for n, c in candidatos]
        return informe
    componentes = crs.sub_crs_list or [crs]
    horizontal = next((c for c in componentes if c.is_projected or c.is_geographic), None)
    vertical = next((c for c in componentes if c.is_vertical), None)
    axes = list(horizontal.axis_info) if horizontal else []
    hor_metros = bool(horizontal and horizontal.is_projected and len(axes) >= 2
                      and all(abs(a.unit_conversion_factor - 1) < 1e-10 for a in axes[:2]))
    if vertical:
        estado_z = vertical.name
        unidad_z = vertical.axis_info[0].unit_name
        factor_z = vertical.axis_info[0].unit_conversion_factor
    elif len(axes) >= 3:
        estado_z = "altura declarada en el tercer eje del sistema"
        unidad_z = axes[2].unit_name
        factor_z = axes[2].unit_conversion_factor
    else:
        estado_z = "referencia vertical sin declarar"
        unidad_z = None
        factor_z = None
    epsg = horizontal.to_epsg() if horizontal else None
    informe.update(estado="declarado_en_cabecera" if fuente.startswith("cabecera") else "declarado_en_auxiliar",
                   nombre=crs.name, epsg=crs.to_epsg(), epsg_horizontal=epsg,
                   horizontal_en_metros=hor_metros, referencia_vertical=estado_z,
                   unidad_vertical=unidad_z, factor_vertical_a_metros=factor_z, wkt=crs.to_wkt())
    if not hor_metros:
        avisos.append("La referencia declarada no acredita ejes horizontales proyectados en metros.")
    if unidad_z is None:
        avisos.append("Verificar unidad y origen de las cotas Z antes de incorporar datos externos.")
    return informe


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("nube", type=Path)
    print(json.dumps(inspeccionar(cli.parse_args().nube), indent=2, ensure_ascii=False))
