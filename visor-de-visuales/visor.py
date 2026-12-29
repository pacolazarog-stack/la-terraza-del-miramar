"""Visor de planta, sección y perspectiva del modelo de visibilidad."""
import numpy as np
from matplotlib.patches import Polygon
from matplotlib.collections import LineCollection
from mpl_toolkits.mplot3d.art3d import Poly3DCollection


def lados(hueco):
    a = np.asarray(hueco["base_izquierda"], dtype=float)
    u = np.asarray(hueco["base_derecha"], dtype=float) - a
    v = (np.asarray(hueco["tercer_vertice"], dtype=float) - a
         if "tercer_vertice" in hueco else np.array([0., 0., float(hueco["altura"])]))
    return a, u, v


def muestras_visibles(hueco, medida):
    a, u, v = lados(hueco)
    filas = medida.get("mapa_visible_de_abajo_arriba", [])
    if not filas:
        return np.empty((0, 3))
    mask = np.array([list(r) for r in filas]) == "1"
    iy, ix = np.nonzero(mask)
    ny, nx = mask.shape
    return a + (ix[:, None] + .5) * u / nx + (iy[:, None] + .5) * v / ny


def perspectiva_ocular(ax, tri, huecos, ojo, medidas, objetivo):
    """Proyección central con recorte de polígonos delante del ojo."""
    a, u, v = lados(huecos[objetivo])
    frente = a + (u + v) / 2 - ojo
    norma = np.linalg.norm(frente)
    if norma < 1e-8:
        ax.set_title("Desplaza el ojo respecto al centro del hueco")
        return ax
    frente /= norma
    vertical = np.array([0., 0., 1.])
    if abs(frente @ vertical) > .999:
        vertical = np.array([0., 1., 0.])
    derecha = np.cross(frente, vertical)
    derecha /= np.linalg.norm(derecha)
    arriba = np.cross(derecha, frente)
    base = np.column_stack((derecha, arriba, frente))
    plano_cercano = .001
    superficies = []
    for triangulo in tri:
        vertices = (triangulo - ojo) @ base
        recorte = []
        for anterior, actual in zip(np.roll(vertices, 1, axis=0), vertices):
            dentro = actual[2] >= plano_cercano
            if dentro != (anterior[2] >= plano_cercano):
                t = (plano_cercano - anterior[2]) / (actual[2] - anterior[2])
                recorte.append(anterior + t * (actual - anterior))
            if dentro:
                recorte.append(actual)
        if len(recorte) >= 3:
            puntos = np.asarray(recorte)
            superficies.append((puntos[:, 2].mean(), puntos[:, :2] / puntos[:, 2, None]))
    for _, poligono in sorted(superficies, key=lambda par: -par[0]):
        ax.add_patch(Polygon(poligono, facecolor="#c5cdd7", edgecolor="#607589",
                             linewidth=.5, clip_on=True))
    for hueco in huecos:
        medida = medidas.get(hueco["id"])
        if medida:
            puntos = (muestras_visibles(hueco, medida) - ojo) @ base
            puntos = puntos[puntos[:, 2] >= plano_cercano]
            ax.scatter(*(puntos[:, :2] / puntos[:, 2, None]).T, s=5, c="#16855b")
    ax.set(xlim=(-1, 1), ylim=(-.75, .75), aspect="equal")
    ax.set_axis_off()
    ax.set_title(f"Desde el ojo · hacia {huecos[objetivo]['id']} · 90° horizontales", loc="left")
    return ax


def dibujar(fig, modo, escenario=None, huecos=(), ojo=None, medidas=(), planta=None, objetivo=0):
    fig.clear()
    perspectiva = modo == "Axonometría"
    ax = fig.add_subplot(111, projection="3d" if perspectiva else None)
    ax.set_facecolor("#f6f8fb")
    ax.grid(alpha=.22)
    if escenario is None:
        texto = ax.text2D if perspectiva else ax.text
        texto(.5, .5, "Abre un modelo para ver su geometría", ha="center",
                va="center", transform=ax.transAxes, color="#475569")
        ax.set_axis_off()
        return ax

    tri = np.asarray(escenario["triangulos_opacos"], dtype=float).reshape(-1, 3, 3)
    por_hueco = {m["hueco"]: m for m in medidas}
    if modo == "Desde el ojo":
        if ojo is not None and huecos:
            return perspectiva_ocular(ax, tri, huecos, np.asarray(ojo), por_hueco, objetivo)
        ax.set_title("Define la posición del ojo")
        return ax
    if perspectiva:
        ax.set_proj_type("ortho")
        ax.view_init(elev=30, azim=-45)
    ejes = (0, 2) if modo == "Sección" else (0, 1)
    if len(tri):
        if perspectiva:
            ax.add_collection3d(Poly3DCollection(tri, facecolor="#94a3b8",
                                                 edgecolor="#607589", linewidth=.3, alpha=.36), autolim=False)
        else:
            bordes = tri[:, [0, 1, 2, 0]][:, :, ejes]
            ax.add_collection(LineCollection(bordes, colors="#94a3b8", linewidths=.7, alpha=.65))
    entradas = [tri.reshape(-1, 3)]
    for hueco in huecos:
        a, u, v = lados(hueco)
        pol = np.array([a, a + u, a + u + v, a + v, a])
        entradas.append(pol)
        medida = por_hueco.get(hueco["id"])
        visible = muestras_visibles(hueco, medida) if medida is not None else np.empty((0, 3))
        if ojo is not None:
            limite = np.stack((np.broadcast_to(ojo, (4, 3)), pol[:4]), axis=1)
            muestra = visible[::max(1, (len(visible) + 79) // 80)]
            rayos = np.stack((np.broadcast_to(ojo, muestra.shape), muestra), axis=1)
            if perspectiva:
                for inicio, fin in limite:
                    ax.plot(*np.stack((inicio, fin)).T, "--", color="#9a6329", linewidth=.9)
                if len(rayos):
                    # NaN separa segmentos; una sola llamada dibuja todos los rayos.
                    tramos = np.full((len(rayos), 3, 3), np.nan)
                    tramos[:, :2, :] = rayos
                    ax.plot(*tramos.reshape(-1, 3).T, color="#16855b", linewidth=.6, alpha=.3)
            else:
                ax.add_collection(LineCollection(limite[:, :, ejes], colors="#9a6329",
                                                 linestyles="--", linewidths=.9))
                ax.add_collection(LineCollection(rayos[:, :, ejes], colors="#16855b",
                                                 linewidths=.6, alpha=.3))
        if perspectiva:
            ax.plot(*pol.T, color="#087e8b", linewidth=1.5)
            if len(visible):
                ax.scatter(*visible.T, s=4, c="#16855b", alpha=.85, depthshade=False)
        else:
            ax.plot(*pol[:, ejes].T, color="#087e8b", linewidth=2)
            if len(visible):
                ax.scatter(*visible[:, ejes].T, s=4, c="#16855b", alpha=.8)
    if ojo is not None:
        punto = np.asarray(ojo, dtype=float)
        entradas.append(punto[None, :])
        if perspectiva:
            ax.scatter(*punto, c="#c44b29", s=65, marker="o", depthshade=False)
            ax.text(*punto, "  Ojo", color="#993d25")
        else:
            x, y = punto[list(ejes)]
            ax.scatter(x, y, c="#c44b29", s=65, marker="o", zorder=5)
            ax.annotate("Ojo", (x, y), xytext=(7, 7), textcoords="offset points", color="#993d25")
    puntos = np.concatenate(entradas)
    if len(puntos):
        minimo, maximo = puntos.min(axis=0), puntos.max(axis=0)
        margen = np.maximum((maximo - minimo) * .10, .25)
        lo, hi = minimo - margen, maximo + margen
        if perspectiva:
            ax.set(xlim=(lo[0], hi[0]), ylim=(lo[1], hi[1]), zlim=(lo[2], hi[2]),
                   xlabel="X (m)", ylabel="Y (m)", zlabel="Z (m)")
            ax.set_box_aspect(hi - lo)
        else:
            i, j = ejes
            ax.set(xlim=(lo[i], hi[i]), ylim=(lo[j], hi[j]),
                   xlabel="X (m)", ylabel="Z (m)" if j == 2 else "Y (m)")
            ax.set_aspect("equal", adjustable="box")
    if modo == "Sección" and planta is not None:
        ax.axhline(planta, color="#3366a1", linewidth=1, linestyle="--")
    titulo = {"Planta": "Planta · clic para situar X e Y",
              "Sección": "Alzado X–Z · clic para fijar Z",
              "Axonometría": "Axonometría · arrastra para girar"}[modo]
    ax.set_title(titulo, fontsize=11, loc="left")
    return ax
