# Miramar · Visor de visuales

Aplicación de escritorio para representar y medir líneas de visión entre un observador y varios huecos dentro de un modelo tridimensional.

## Inicio

Instala Python con Tkinter. Abre una terminal en esta carpeta y ejecuta:

```powershell
python -m pip install -r requirements.txt
python ventana.py
```

Pulsa **Cargar ejemplo** para abrir la escena de prueba. En planta puedes mover el observador con un clic. La opción Sección muestra la proyección X–Z. En Axonometría puedes girar el modelo. **Desde el ojo** apunta hacia el hueco seleccionado.

Pulsa **Calcular visibilidad** para representar en verde los rayos libres y obtener el porcentaje visible por hueco. Exporta el resultado en JSON o guarda la vista con el botón de imagen del visor.

Los ejemplos son sintéticos. Los modelos propios se abren desde un archivo JSON, con todos los puntos y cotas en metros y referidos al mismo origen. El visor no importa directamente la geometría de Autodesk ReCap. Consulta [LEEME.txt](LEEME.txt) para el método y el formato de los modelos.
