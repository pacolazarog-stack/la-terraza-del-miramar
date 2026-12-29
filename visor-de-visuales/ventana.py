"""Interfaz para definir plantas y calcular la visibilidad desde un observador."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import json
import math
from pathlib import Path
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

from visibilidad import ejecutar
from visor import dibujar
from matplotlib.figure import Figure
from matplotlib.backends.backend_tkagg import FigureCanvasTkAgg, NavigationToolbar2Tk


def numero(texto):
    n = float(texto.strip().replace(",", "."))
    if not math.isfinite(n):
        raise ValueError("Las coordenadas y distancias deben ser números finitos.")
    return n


def cotas_plantas(cota_base, filas):
    """Cada fila indica nombre y desnivel desde la planta anterior."""
    cota = numero(cota_base)
    cotas = {}
    for linea in filas.splitlines():
        if not linea.strip():
            continue
        nombre, separador, distancia = linea.partition(";")
        nombre = nombre.strip()
        if not separador or not nombre or nombre in cotas:
            raise ValueError("Escribe cada planta una sola vez, con el formato «nombre; separación».")
        salto = numero(distancia)
        if (not cotas and salto != 0) or (cotas and salto <= 0):
            raise ValueError("La primera separación debe ser 0. Las siguientes deben ser positivas.")
        cota += salto
        if not math.isfinite(cota):
            raise ValueError("La cota acumulada excede el intervalo numérico.")
        cotas[nombre] = cota
    if not cotas:
        raise ValueError("Añade al menos una planta.")
    return cotas


def crear_observador(x, y, altura, planta=None, cotas=None):
    valor = numero(altura)
    z = valor if planta is None else cotas[planta] + valor
    if not math.isfinite(z) or (planta is not None and valor < 0):
        raise ValueError("La altura sobre la planta debe ser positiva o cero.")
    ojo = [numero(x), numero(y), z]
    return {"id": "Punto de vista", "ojo": ojo, "planta": planta,
            "altura_sobre_planta_m": valor if planta is not None else None}


class Ventana:
    def __init__(self, raiz):
        self.raiz = raiz
        self.modelo = self.resultado = None
        self.cotas = {}
        self.executor = ThreadPoolExecutor(max_workers=1)
        raiz.title("Miramar | Visor de visuales")
        raiz.configure(background="#edf2f6")
        estilo = ttk.Style(raiz)
        estilo.theme_use("clam")
        estilo.configure(".", font=("Segoe UI", 10), foreground="#183048", background="#edf2f6")
        estilo.configure("Cabecera.TFrame", background="#132b42")
        estilo.configure("Cabecera.TLabel", background="#132b42", foreground="white",
                         font=("Segoe UI", 18, "bold"))
        estilo.configure("Accion.TButton", background="#006c70", foreground="white", padding=(12, 7))
        estilo.map("Accion.TButton", background=[("active", "#00585c"), ("disabled", "#889ba5")])
        estilo.configure("Vista.TButton", padding=(8, 6))
        estilo.configure("TButton", padding=(8, 5))
        cabecera = ttk.Frame(raiz, padding=(18, 12), style="Cabecera.TFrame")
        cabecera.pack(fill="x")
        ttk.Label(cabecera, text="Miramar · Visor de visuales", style="Cabecera.TLabel").pack(side="left")
        ttk.Button(cabecera, text="Abrir modelo", command=self.abrir).pack(side="right")
        ttk.Button(cabecera, text="Cargar ejemplo", command=self.abrir_ejemplo).pack(side="right", padx=8)
        raiz.geometry("1280x820")
        raiz.minsize(1050, 760)
        paneles = ttk.Panedwindow(raiz, orient="horizontal")
        paneles.pack(fill="both", expand=True)
        interfaz = ttk.Frame(paneles, padding=14)
        paneles.add(interfaz, weight=1)
        visor = ttk.Frame(paneles, padding=12)
        paneles.add(visor, weight=2)
        interfaz.columnconfigure(1, weight=1)
        interfaz.rowconfigure(14, weight=1)
        self.archivo = tk.StringVar(value="Carga un modelo JSON de huecos y obstáculos.")
        self.base = tk.StringVar(value="0")
        self.planta = tk.StringVar()
        self.modo = tk.StringVar(value="planta")
        self.x, self.y, self.altura = (tk.StringVar(value=v) for v in ("0", "0", "1,65"))
        self.paso = tk.StringVar(value="0,05")
        self.cota_ojo = tk.StringVar(value="—")
        self.rotulo_altura = tk.StringVar(value="Altura sobre la planta (m)")
        ttk.Label(interfaz, text="Modelo activo").grid(row=0, column=0, sticky="w")
        ttk.Label(interfaz, textvariable=self.archivo).grid(row=0, column=1, sticky="w", padx=8)
        ttk.Label(interfaz, text="Edificio · plantas de abajo arriba", font=("", 12, "bold")).grid(
            row=1, column=0, columnspan=2, sticky="w", pady=(14, 4))
        self.entrada(interfaz, 2, "Cota de la primera planta (m)", self.base)
        ttk.Label(interfaz, text="Nombre; separación desde la planta anterior (m)").grid(
            row=3, column=0, columnspan=2, sticky="w")
        self.niveles = tk.Text(interfaz, height=4, width=39, relief="flat", padx=8, pady=5)
        self.niveles.insert("1.0", "Planta baja; 0\nPrimera; 3\nSegunda; 3\nCubierta; 3")
        self.niveles.grid(row=4, column=0, columnspan=2, sticky="ew", pady=(3, 5))
        ttk.Button(interfaz, text="Calcular cotas de plantas", command=self.actualizar).grid(
            row=5, column=0, sticky="w")
        self.selector = ttk.Combobox(interfaz, textvariable=self.planta, state="readonly")
        self.selector.grid(row=5, column=1, sticky="ew")
        modos = ttk.Frame(interfaz)
        modos.grid(row=6, column=0, columnspan=2, sticky="w", pady=8)
        for t, v in (("Altura relativa a planta", "planta"), ("Cota Z absoluta", "absoluta")):
            ttk.Radiobutton(modos, text=t, value=v, variable=self.modo, command=self.cambiar_modo).pack(
                side="left", padx=(0, 12))
        self.entrada(interfaz, 7, "Coordenada X (m)", self.x)
        self.entrada(interfaz, 8, "Coordenada Y (m)", self.y)
        ttk.Label(interfaz, textvariable=self.rotulo_altura).grid(row=9, column=0, sticky="w")
        ttk.Entry(interfaz, textvariable=self.altura).grid(row=9, column=1, sticky="ew")
        self.entrada(interfaz, 10, "Paso máximo de muestreo (m)", self.paso)
        ttk.Label(interfaz, text="Cota del ojo en el modelo (m)").grid(row=11, column=0, sticky="w")
        ttk.Label(interfaz, textvariable=self.cota_ojo).grid(row=11, column=1, sticky="w")
        ttk.Label(interfaz, text="Niveles iniciales de ejemplo. Usa el mismo origen, ejes y unidades que el modelo.",
                  wraplength=560).grid(row=12, column=0, columnspan=2, sticky="w", pady=5)
        barra = ttk.Frame(interfaz)
        barra.grid(row=13, column=0, columnspan=2, sticky="w", pady=5)
        self.boton = ttk.Button(barra, text="Calcular visibilidad", style="Accion.TButton", command=self.calcular)
        self.boton.pack(side="left")
        ttk.Button(barra, text="Exportar resultados", command=self.guardar).pack(side="left", padx=7)
        self.salida = tk.Text(interfaz, height=6, width=44, wrap="word", state="disabled", relief="flat", padx=8, pady=6)
        self.salida.grid(row=14, column=0, columnspan=2, sticky="nsew")
        controles = ttk.Frame(visor)
        controles.pack(fill="x")
        self.vista = tk.StringVar(value="Planta")
        for modo in ("Planta", "Sección", "Axonometría", "Desde el ojo"):
            ttk.Radiobutton(controles, text=modo, value=modo, variable=self.vista,
                            command=self.redibujar).pack(side="left", padx=5)
        fila_escenario = ttk.Frame(visor)
        fila_escenario.pack(fill="x", pady=6)
        ttk.Label(fila_escenario, text="Escenario").pack(side="left")
        self.escenario = ttk.Combobox(fila_escenario, state="readonly")
        self.escenario.pack(side="left", fill="x", expand=True, padx=6)
        self.escenario.bind("<<ComboboxSelected>>", lambda _: self.redibujar())
        fila_objetivo = ttk.Frame(visor)
        fila_objetivo.pack(fill="x")
        ttk.Label(fila_objetivo, text="Dirigir la mirada a").pack(side="left")
        self.objetivo = ttk.Combobox(fila_objetivo, state="readonly")
        self.objetivo.pack(side="left", fill="x", expand=True, padx=6)
        self.objetivo.bind("<<ComboboxSelected>>", lambda _: self.redibujar())
        self.figura = Figure(figsize=(6, 5), dpi=100, layout="constrained")
        self.canvas = FigureCanvasTkAgg(self.figura, master=visor)
        self.canvas.get_tk_widget().pack(fill="both", expand=True)
        self.barra_visora = NavigationToolbar2Tk(self.canvas, visor, pack_toolbar=False)
        self.barra_visora.pack(fill="x")
        self.canvas.mpl_connect("button_press_event", self.elegir_punto)
        ttk.Label(visor, text="Gris: obstáculos · Azul: huecos · Verde: rayos libres · Línea discontinua: límite geométrico del haz",
                  wraplength=500).pack(anchor="w", pady=4)
        self.eje = None
        self.redibujo = None
        for variable in (self.x, self.y, self.base, self.planta, self.altura):
            variable.trace_add("write", self.previsualizar)
        self.niveles.bind("<KeyRelease>", self.previsualizar)
        self.actualizar()

    @staticmethod
    def entrada(padre, fila, titulo, variable):
        ttk.Label(padre, text=titulo).grid(row=fila, column=0, sticky="w", padx=(0, 8))
        ttk.Entry(padre, textvariable=variable).grid(row=fila, column=1, sticky="ew", pady=2)

    def cargar_cotas(self):
        return cotas_plantas(self.base.get(), self.niveles.get("1.0", "end"))

    def actualizar(self):
        try:
            self.cotas = self.cargar_cotas()
        except ValueError as exc:
            messagebox.showerror("Plantas", str(exc))
            return
        actual = self.planta.get()
        self.selector.configure(values=list(self.cotas))
        if actual not in self.cotas:
            self.planta.set(next(iter(self.cotas)))
        self.previsualizar()

    def cambiar_modo(self):
        por_planta = self.modo.get() == "planta"
        self.selector.configure(state="readonly" if por_planta else "disabled")
        self.rotulo_altura.set("Altura sobre la planta (m)" if por_planta else "Cota Z absoluta (m)")
        self.previsualizar()

    def observador(self):
        planta = self.planta.get() if self.modo.get() == "planta" else None
        return crear_observador(self.x.get(), self.y.get(), self.altura.get(),
                                planta, self.cargar_cotas() if planta is not None else None)

    def previsualizar(self, *_):
        try:
            z = self.observador()["ojo"][2]
            self.cota_ojo.set(f"{z:.4f}".replace(".", ","))
        except (ValueError, KeyError):
            self.cota_ojo.set("—")

        if self.redibujo is not None:
            self.raiz.after_cancel(self.redibujo)
        self.redibujo = self.raiz.after(120, self.redibujar)

    def redibujar(self):
        try:
            self.dibujar_vista()
        except (ValueError, TypeError, KeyError, IndexError, AttributeError) as exc:
            self.figura.clear()
            self.eje = self.figura.add_subplot()
            self.eje.set_axis_off()
            self.eje.set_title(f"No se pudo dibujar: {self.vista.get()}")
            self.canvas.draw_idle()
            messagebox.showerror("Visor del modelo", f"{type(exc).__name__}: {exc}")

    def dibujar_vista(self):
        if self.redibujo is not None:
            self.raiz.after_cancel(self.redibujo)
            self.redibujo = None
        if self.modelo is None:
            self.eje = dibujar(self.figura, self.vista.get())
        else:
            indice = max(0, self.escenario.current())
            caso = self.modelo["escenarios"][indice]
            try:
                punto = self.observador()
            except (ValueError, KeyError):
                punto = None
            medidas = ()
            if self.resultado and punto and self.resultado["observador"]["ojo"] == punto["ojo"]:
                medidas = self.resultado["escenarios"][indice]["detalle"][0]["medidas"]
            planta = None
            if punto and punto["planta"] is not None:
                planta = self.cargar_cotas()[punto["planta"]]
            self.eje = dibujar(self.figura, self.vista.get(), caso, self.modelo["huecos"],
                               punto["ojo"] if punto else None, medidas, planta,
                               max(0, self.objetivo.current()))
        self.canvas.draw_idle()

    def elegir_punto(self, evento):
        if (self.modelo is None or evento.inaxes is not self.eje or evento.button != 1
                or self.barra_visora.mode or evento.xdata is None or evento.ydata is None):
            return
        if self.vista.get() == "Planta":
            self.x.set(f"{evento.xdata:.4f}")
            self.y.set(f"{evento.ydata:.4f}")
        elif self.vista.get() == "Sección":
            self.modo.set("absoluta")
            self.altura.set(f"{evento.ydata:.4f}")
            self.cambiar_modo()

    def abrir(self):
        ruta = filedialog.askopenfilename(filetypes=[("Modelo JSON", "*.json")])
        if ruta:
            self.cargar_modelo(Path(ruta))

    def abrir_ejemplo(self):
        self.cargar_modelo(Path(__file__).with_name("ejemplo.json"))

    def cargar_modelo(self, ruta):
        try:
            modelo = json.loads(Path(ruta).read_text(encoding="utf-8"))
            if not modelo["huecos"] or not modelo["escenarios"]:
                raise ValueError("El modelo debe tener objetivos y escenarios.")
        except (OSError, ValueError, KeyError, TypeError) as exc:
            messagebox.showerror("Modelo", str(exc))
            return
        self.modelo = modelo
        self.resultado = None
        self.archivo.set(Path(ruta).name)
        self.escenario.configure(values=[caso["id"] for caso in modelo["escenarios"]])
        self.escenario.current(0)
        self.objetivo.configure(values=[hueco["id"] for hueco in modelo["huecos"]])
        self.objetivo.current(0)
        previo = (modelo.get("observadores") or [{}])[0].get("ojo")
        if isinstance(previo, list) and len(previo) == 3:
            for var, valor in zip((self.x, self.y, self.altura), previo):
                var.set(str(valor))
            self.modo.set("absoluta")
            self.cambiar_modo()
        self.mostrar("Modelo cargado. Comprueba la coordenada del ojo antes de medir.")
        self.redibujar()

    def mostrar(self, texto):
        self.salida.configure(state="normal")
        self.salida.delete("1.0", "end")
        self.salida.insert("1.0", texto)
        self.salida.configure(state="disabled")

    def calcular(self):
        if self.modelo is None:
            messagebox.showerror("Medición", "Abre primero un modelo JSON.")
            return
        try:
            punto = self.observador()
            paso = numero(self.paso.get())
            if paso <= 0:
                raise ValueError("El paso de muestreo debe ser mayor que cero.")
        except (ValueError, KeyError) as exc:
            messagebox.showerror("Punto de vista", f"Comprueba la planta y las coordenadas. {exc}")
            return
        datos = deepcopy(self.modelo)
        datos["observadores"] = [punto]
        self.resultado = None
        self.boton.configure(state="disabled")
        self.mostrar("Calculando la visibilidad…")
        tarea = self.executor.submit(ejecutar, datos, paso)
        self.raiz.after(100, self.comprobar, tarea, punto, paso)

    def comprobar(self, tarea, punto, paso):
        if not tarea.done():
            self.raiz.after(100, self.comprobar, tarea, punto, paso)
            return
        self.boton.configure(state="normal")
        try:
            valores = tarea.result()
        except Exception as exc:
            self.mostrar(str(exc))
            return
        self.resultado = {"observador": punto, "paso_maximo_m": paso, "escenarios": valores}
        lineas = [f"Ojo XYZ: {punto['ojo']} m"]
        for caso in valores:
            lineas.append(caso["escenario"])
            for m in caso["detalle"][0]["medidas"]:
                lineas.append(f"  {m['hueco']}: {m['area_visible_m2']:g} m² visibles "
                              f"({m['porcentaje_visible']:g} %)")
        self.mostrar("\n".join(lineas))
        self.redibujar()

    def guardar(self):
        if self.resultado is None:
            messagebox.showerror("Resultado", "Calcula primero la visibilidad.")
            return
        ruta = filedialog.asksaveasfilename(defaultextension=".json", filetypes=[("Resultado JSON", "*.json")])
        if ruta:
            Path(ruta).write_text(json.dumps(self.resultado, ensure_ascii=False, indent=2, allow_nan=False),
                                  encoding="utf-8")


if __name__ == "__main__":
    raiz = tk.Tk()
    Ventana(raiz)
    raiz.mainloop()
