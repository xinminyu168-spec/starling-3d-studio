package com.starling.filament

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.provider.OpenableColumns
import android.widget.*
import java.io.File
import org.json.JSONObject

/**
 * Godot-only candidate host. Uses the existing package, library and archive.
 * No Filament renderer, renderer fallback or secondary model store.
 */
class MainActivity : Activity() {
    private val projects by lazy { getSharedPreferences("studio_model_projects",0) }
    private val ui by lazy { getSharedPreferences("studio_ui",0) }
    private lateinit var list: LinearLayout
    private lateinit var status: TextView
    private lateinit var updates: AppUpdates
    private var busy=false
    private var pendingId:String?=null
    private var pendingSession:String?=null
    private var pendingBaseline:String?=null
    private var exportId:String?=null
    private val OPEN_GODOT=701
    private val IMPORT_GLB=702
    private val IMPORT_ZIP=703
    private val EXPORT_GLB=704
    private val EXPORT_ZIP=705
    private fun title(file:File)=ui.getString("model-name-"+file.name,null)?:file.name.take(12)+".glb"
    private fun notice(s:String){status.text=s;Toast.makeText(this,s,Toast.LENGTH_SHORT).show()}
    override fun onCreate(state:Bundle?){
        super.onCreate(state)
        pendingId=state?.getString("pendingId")
        pendingSession=state?.getString("pendingSession")
        pendingBaseline=state?.getString("pendingBaseline")
        exportId=state?.getString("exportId")
        updates=AppUpdates(this)
        val root=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(20,20,20,20)}
        status=TextView(this).apply{text="星灵 · Godot 工程工作台";textSize=20f}
        root.addView(status)
        fun button(label:String,action:()->Unit){root.addView(Button(this).apply{text=label;setOnClickListener{if(!busy)action()}})}
        button("导入 GLB"){pick(IMPORT_GLB,"*/*")}
        button("导入工程 ZIP"){pick(IMPORT_ZIP,"application/zip")}
        button("打开原角色素材"){
            AlertDialog.Builder(this).setTitle("原角色素材").setItems(arrayOf("原始完整模型","轻量模型","原分区模型")){_,i->
                val names=arrayOf("full.glb","mobile.glb","native_full.glb")
                val labels=arrayOf("原角色 · 完整.glb","原角色 · 轻量.glb","原角色 · 分区.glb")
                background("正在准备原角色素材"){
                    StudioAssets.cachePackagedAssets(this)
                    val source=StudioAssets.file(this,names[i])
                    val file=source.inputStream().use{ModelFiles.install(this,it)}
                    if(!ui.contains("model-name-"+file.name))check(ui.edit().putString("model-name-"+file.name,labels[i]).commit())
                    runOnUiThread{if(!isDestroyed)list.post{if(!isDestroyed&&!busy)openModel(file)}}
                }
            }.setNegativeButton("取消",null).show()
        }
        button("回收站"){trashDialog()}
        button("检查更新"){updates.check(true)}
        val scroll=ScrollView(this)
        list=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
        scroll.addView(list);root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        setContentView(root);refresh()
        if(state==null){
            val id=projects.getString("lastModel",null)
            if(id!=null)ModelFiles.find(this,id)?.let{file->root.post{if(!isFinishing)openModel(file)}}
        }
    }
    override fun onResume(){super.onResume();if(::updates.isInitialized)updates.start()}
    override fun onPause(){if(::updates.isInitialized)updates.stop();super.onPause()}
    override fun onSaveInstanceState(out:Bundle){
        super.onSaveInstanceState(out)
        out.putString("pendingId",pendingId);out.putString("pendingSession",pendingSession)
        out.putString("pendingBaseline",pendingBaseline);out.putString("exportId",exportId)
    }
    private fun refresh(){
        list.removeAllViews()
        for(file in ModelFiles.list(this)){
            val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
            row.addView(Button(this).apply{isAllCaps=false;text=title(file);contentDescription="打开素材 "+title(file);setOnClickListener{if(!busy)openModel(file)}},LinearLayout.LayoutParams(0,-2,1f))
            row.addView(Button(this).apply{text="管理";setOnClickListener{if(!busy)manage(file)}})
            list.addView(row)
        }
    }
    private fun background(label:String,work:()->Unit){
        if(busy)return
        busy=true;status.text=label
        Thread{
            val result=runCatching{work()}
            runOnUiThread{
                busy=false
                if(!isDestroyed){result.onFailure{notice(it.message?:"操作失败")};refresh()}
            }
        }.start()
    }
    private fun baseline(file:File):String{
        val stored=projects.getString("project-"+file.name,null)
        return stored?:ProjectArchive.normalize(JSONObject().put("schema",1)).toString()
    }
    private fun openModel(file:File){
        if(pendingSession!=null||isFinishing||isDestroyed)return
        GodotPreviewBudget.rejection(this,file)?.let{notice(it);return}
        background("正在校验模型"){
            ModelFiles.verifyStored(file)
            val raw=baseline(file)
            // Validate legacy state, but do not replace it with normalized data.
            ProjectArchive.normalize(JSONObject(raw))
            val token=checkNotNull(GodotPoseExchange.newSession(this))
            runOnUiThread{
                if(isFinishing||isDestroyed)return@runOnUiThread
                if(!projects.edit().putString("project-"+file.name,raw).putString("lastModel",file.name).commit()){
                    notice("无法保存工程状态");return@runOnUiThread
                }
                pendingId=file.name;pendingSession=token;pendingBaseline=raw
                try{
                    startActivityForResult(Intent(this,GodotPreviewActivity::class.java)
                        .putExtra("model_id",file.name).putExtra("pose",raw).putExtra("pose_session",token),OPEN_GODOT)
                    android.util.Log.i("StarlingEngine","STARLING_GODOT_ONLY_OPEN")
                }catch(e:Exception){
                    pendingId=null;pendingSession=null;pendingBaseline=null
                    notice("Godot 无法启动，原工程未删除")
                }
            }
        }
    }
    private fun pick(code:Int,mime:String){
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).setType(mime).addCategory(Intent.CATEGORY_OPENABLE),code)
    }
    private fun export(file:File,archive:Boolean){
        exportId=file.name
        startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).setType(if(archive)"application/zip" else "application/octet-stream")
            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,if(archive)title(file).removeSuffix(".glb")+".zip" else title(file)),if(archive)EXPORT_ZIP else EXPORT_GLB)
    }
    private fun manage(file:File){
        AlertDialog.Builder(this).setTitle(title(file)).setItems(arrayOf("重命名","导出 GLB","导出工程 ZIP","移入回收站")){_,which->
            when(which){
                0->{val input=EditText(this).apply{setText(title(file).removeSuffix(".glb"))}
                    AlertDialog.Builder(this).setTitle("重命名").setView(input).setNegativeButton("取消",null).setPositiveButton("保存"){_,_->
                        runCatching{ModelFiles.rename(this,file.name,input.text.toString())}.onFailure{notice(it.message?:"重命名失败")};refresh()
                    }.show()}
                1->export(file,false)
                2->export(file,true)
                3->AlertDialog.Builder(this).setMessage("将素材移入回收站？").setNegativeButton("取消",null).setPositiveButton("移入"){_,_->
                    runCatching{ModelFiles.trash(this,file.name)}.onSuccess{
                        if(projects.getString("lastModel",null)==file.name)projects.edit().remove("lastModel").commit()
                        refresh()
                    }.onFailure{notice(it.message?:"操作失败")}
                }.show()
            }
        }.show()
    }
    private fun trashDialog(){
        val items=ModelFiles.trashed(this)
        if(items.isEmpty()){notice("回收站为空");return}
        AlertDialog.Builder(this).setTitle("恢复素材").setItems(items.map(::title).toTypedArray()){_,i->
            runCatching{ModelFiles.restoreTrashed(this,items[i].name)}.onFailure{notice(it.message?:"恢复失败")};refresh()
        }.setNegativeButton("关闭",null).show()
    }
    @Deprecated("Activity result API retained for existing Android compatibility")
    override fun onActivityResult(code:Int,result:Int,data:Intent?){
        super.onActivityResult(code,result,data)
        if(code==OPEN_GODOT){
            val id=pendingId;val token=pendingSession;val raw=pendingBaseline
            pendingId=null;pendingSession=null;pendingBaseline=null
            if(id!=null&&token!=null){
                val key="project-"+id
                val merged=GodotPoseExchange.consume(this,token,id,raw,projects.getString(key,null))
                if(merged!=null){
                    if(projects.edit().putString(key,merged.toString()).putString("lastModel",id).commit())
                        {android.util.Log.i("StarlingEngine","STARLING_GODOT_ONLY_COMMITTED");notice("工程已保存")}
                    else notice("工程保存失败")
                }else status.text="已返回模型库 · 未写入编辑结果"
            }
            refresh();return
        }
        if(result!=RESULT_OK)return
        val uri=data?.data?:return
        when(code){
            IMPORT_GLB->background("正在导入模型"){
                val name=contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use{if(it.moveToFirst())it.getString(0)else null}
                val file=checkNotNull(contentResolver.openInputStream(uri)).use{ModelFiles.install(this,it)}
                if(!ui.contains("model-name-"+file.name))check(ui.edit().putString("model-name-"+file.name,ModelFiles.safeDisplayName(name)).commit())
                runOnUiThread{if(!isDestroyed)notice("素材已保存，请在模型库打开")}
            }
            IMPORT_ZIP->background("正在校验工程"){
                val snapshot=checkNotNull(contentResolver.openInputStream(uri)).use{ProjectArchive.read(this,it)}
                val key="project-"+snapshot.file.name
                runOnUiThread{
                    if(isDestroyed)return@runOnUiThread
                    fun restore(){
                        check(projects.edit().putString(key,snapshot.state.toString()).commit())
                        if(!ui.contains("model-name-"+snapshot.file.name))ui.edit().putString("model-name-"+snapshot.file.name,snapshot.name).commit()
                        refresh();notice("工程已导入")
                    }
                    if(projects.contains(key))AlertDialog.Builder(this).setMessage("同一模型已有工程设置，是否恢复备份？").setNegativeButton("保留当前",null).setPositiveButton("恢复"){_,_->runCatching{restore()}.onFailure{notice(it.message?:"恢复失败")}}.show()
                    else runCatching{restore()}.onFailure{notice(it.message?:"恢复失败")}
                }
            }
            EXPORT_GLB,EXPORT_ZIP->{
                val id=exportId;exportId=null
                val file=id?.let{ModelFiles.find(this,it)}?:return
                background("正在导出"){
                    ModelFiles.verifyStored(file)
                    checkNotNull(contentResolver.openOutputStream(uri,"w")).use{out->
                        if(code==EXPORT_ZIP)ProjectArchive.write(ProjectArchive.Snapshot(file,title(file),JSONObject(baseline(file))),out)
                        else file.inputStream().use{it.copyTo(out,65536)}
                    }
                    runOnUiThread{if(!isDestroyed)notice("导出完成")}
                }
            }
        }
    }
}
